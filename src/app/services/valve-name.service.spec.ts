import { ValveNameService } from './valve-name.service';

describe('ValveNameService', () => {
  beforeEach(() => {
    localStorage.removeItem('samas_nomes_valvulas');
  });

  it('uses the default name when no custom name is saved', () => {
    const service = new ValveNameService();

    expect(service.getName(12, 1, 'Válvula A')).toBe('Válvula A');
  });

  it('persists custom names separately by node and channel', () => {
    const service = new ValveNameService();
    service.setName(12, 1, 'Horta');

    const restored = new ValveNameService();

    expect(restored.getName(12, 1, 'Válvula A')).toBe('Horta');
    expect(restored.getName(12, 2, 'Válvula B')).toBe('Válvula B');
    expect(restored.getName(13, 1, 'Válvula A')).toBe('Válvula A');
  });
});
