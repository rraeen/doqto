import {
  CreatePharmacyAddressRequestSchema,
  MY_ADDRESSES_MAX,
  UpdatePharmacyAddressRequestSchema,
  type PharmacyAddress as PharmacyAddressDto,
  type PharmacyAddressList,
} from '@doqto/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AppException } from '../common/http/app-exception';
import { zodCheck } from '../common/http/zod-check';
import { PharmacyAddress, type PharmacyAddressDocument } from './pharmacy-address.schema';
import { PharmacyDeliveryFeeService } from './pharmacy-delivery-fee.service';

type Stamped = { createdAt: Date; updatedAt: Date };

export function toAddressDto(a: PharmacyAddressDocument): PharmacyAddressDto {
  const stamps = a as unknown as Stamped;
  return {
    id: a._id.toHexString(),
    label: a.label,
    name: a.name,
    phone: a.phone,
    line1: a.line1,
    line2: a.line2 ?? null,
    city: a.city,
    state: a.state,
    pincode: a.pincode,
    location: a.location?.coordinates
      ? { type: 'Point', coordinates: [a.location.coordinates[0], a.location.coordinates[1]] }
      : null,
    isDefault: a.isDefault,
    createdAt: stamps.createdAt.toISOString(),
    updatedAt: stamps.updatedAt.toISOString(),
  };
}

const conflict = (message: string) => new AppException(HttpStatus.CONFLICT, 'CONFLICT', message);

/**
 * The signed-in patient's saved addresses (PH-41). Every query carries the caller's `userId` from
 * the token, so another patient's address is `NOT_FOUND`. Nothing here logs an address.
 */
@Injectable()
export class PharmacyAddressesService {
  constructor(
    @InjectModel(PharmacyAddress.name) private readonly addresses: Model<PharmacyAddress>,
    // PH-100: pins an address saved without a location (best effort, short timeout).
    @Optional() private readonly fees?: PharmacyDeliveryFeeService,
  ) {}

  private async mine(userId: string, id: string): Promise<PharmacyAddressDocument> {
    const found = isValidObjectId(id)
      ? await this.addresses
          .findOne({ _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) })
          .exec()
      : null;
    if (!found) throw AppException.notFound('Address not found');
    return found;
  }

  /** Makes `keep` the only default of the user: the others are cleared first (the index allows one). */
  private async clearOtherDefaults(userId: string, keep?: Types.ObjectId): Promise<void> {
    await this.addresses
      .updateMany(
        {
          userId: new Types.ObjectId(userId),
          isDefault: true,
          ...(keep ? { _id: { $ne: keep } } : {}),
        },
        { $set: { isDefault: false } },
      )
      .exec();
  }

  async list(userId: string): Promise<PharmacyAddressList> {
    const rows = await this.addresses
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ isDefault: -1, createdAt: -1, _id: -1 })
      .exec();
    return { items: rows.map(toAddressDto) };
  }

  async create(userId: string, body: unknown): Promise<PharmacyAddressDto> {
    const input = zodCheck(CreatePharmacyAddressRequestSchema, body);
    const uid = new Types.ObjectId(userId);
    const count = await this.addresses.countDocuments({ userId: uid }).exec();
    if (count >= MY_ADDRESSES_MAX) {
      throw conflict(`You can save up to ${MY_ADDRESSES_MAX} addresses. Delete one first.`);
    }
    const makeDefault = count === 0 || input.isDefault;
    if (makeDefault) await this.clearOtherDefaults(userId);
    try {
      const created = await this.addresses.create({
        userId: uid,
        label: input.label,
        name: input.name,
        phone: input.phone,
        line1: input.line1,
        line2: input.line2 ?? null,
        city: input.city,
        state: input.state,
        pincode: input.pincode,
        location: input.location ?? (await this.fees?.geocode(input)) ?? undefined,
        isDefault: makeDefault,
      });
      return toAddressDto(created);
    } catch (e) {
      // Two requests made a default at the same moment: the second one loses.
      if ((e as { code?: number }).code === 11000) {
        throw conflict('Your default address changed at the same time. Try again.');
      }
      throw e;
    }
  }

  async update(userId: string, id: string, body: unknown): Promise<PharmacyAddressDto> {
    const input = zodCheck(UpdatePharmacyAddressRequestSchema, body);
    const address = await this.mine(userId, id);
    if (input.isDefault === false && address.isDefault) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are invalid',
        {
          issues: [{ path: 'isDefault', message: 'Make another address the default instead' }],
        },
      );
    }
    const { isDefault, location, ...fields } = input;
    const set: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) if (value !== undefined) set[key] = value;
    const update: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    if (location === null) unset['location'] = '';
    else if (location !== undefined) set['location'] = location;
    else if (!address.location?.coordinates) {
      // Still no pin: try once more with the (possibly edited) address.
      const pin = await this.fees?.geocode({
        line1: fields.line1 ?? address.line1,
        city: fields.city ?? address.city,
        state: fields.state ?? address.state,
        pincode: fields.pincode ?? address.pincode,
      });
      if (pin) set['location'] = pin;
    }
    if (isDefault === true && !address.isDefault) {
      await this.clearOtherDefaults(userId, address._id);
      set['isDefault'] = true;
    }
    if (Object.keys(set).length > 0) update['$set'] = set;
    if (Object.keys(unset).length > 0) update['$unset'] = unset;
    try {
      const saved = await this.addresses
        .findOneAndUpdate({ _id: address._id, userId: address.userId }, update, { new: true })
        .exec();
      if (!saved) throw AppException.notFound('Address not found');
      return toAddressDto(saved);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw conflict('Your default address changed at the same time. Try again.');
      }
      throw e;
    }
  }

  /** Deleting the default makes the newest other address the default. */
  async remove(userId: string, id: string): Promise<void> {
    const address = await this.mine(userId, id);
    await this.addresses.deleteOne({ _id: address._id, userId: address.userId }).exec();
    if (!address.isDefault) return;
    const next = await this.addresses
      .findOne({ userId: address.userId })
      .sort({ createdAt: -1, _id: -1 })
      .exec();
    if (next) {
      await this.addresses.updateOne({ _id: next._id }, { $set: { isDefault: true } }).exec();
    }
  }

  /**
   * One saved address for checkout (PH-43): `NOT_FOUND` unless it is this patient's. Returns the
   * values to copy into the order.
   */
  async ownedForOrder(userId: string, id: string): Promise<PharmacyAddressDto> {
    return toAddressDto(await this.mine(userId, id));
  }
}
