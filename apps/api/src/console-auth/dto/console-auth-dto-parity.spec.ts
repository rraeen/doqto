import { ConsoleLoginRequestSchema } from '@doqto/shared';
import { expectParity } from '../../common/testing/dto-parity';
import { ConsoleLoginDto } from './console-auth.dto';

describe('console auth DTOs match the shared contract', () => {
  expectParity([
    [
      'POST /console/auth/login',
      ConsoleLoginDto,
      ConsoleLoginRequestSchema,
      [
        { identifier: 'dr.rao@example.com', password: 'secret' },
        { identifier: 'dr.rao@example.com', password: 'secret', totp: '123456' },
        { identifier: 'dr.rao@example.com', password: 'secret', totp: '  123456  ' },
        { identifier: 'dr.rao@example.com', password: 'secret', totp: '12345' },
        { identifier: 'dr.rao@example.com', password: 'secret', totp: '   ' },
        { identifier: 'dr.rao@example.com', password: 'secret', extra: true },
      ],
    ],
  ]);
});
