import { patientHandover } from './pharmacy-orders.service';

describe('patient handover (DL-03)', () => {
  it('shows the name, and the relation only for neighbour or security', () => {
    expect(patientHandover({ receivedBy: 'Ramesh', relation: 'neighbour', note: 'flat 4B' })).toEqual({
      receivedBy: 'Ramesh',
      receivedByRelation: 'neighbour',
    });
    expect(patientHandover({ receivedBy: 'Ramesh', relation: 'security' }).receivedByRelation).toBe(
      'security',
    );
    expect(patientHandover({ receivedBy: 'Ramesh', relation: 'family' }).receivedByRelation).toBeNull();
    expect(patientHandover({ receivedBy: 'Ramesh', relation: 'patient' })).not.toHaveProperty('note');
  });

  it('shows nothing when the name was left empty', () => {
    expect(patientHandover(null)).toEqual({ receivedBy: null, receivedByRelation: null });
    expect(patientHandover({ relation: 'neighbour', note: 'left it' })).toEqual({
      receivedBy: null,
      receivedByRelation: null,
    });
    expect(patientHandover({})).toEqual({ receivedBy: null, receivedByRelation: null });
  });
});
