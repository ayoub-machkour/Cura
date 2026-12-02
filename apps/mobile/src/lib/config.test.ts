import { resolveApiOrigin } from './config';

describe('adresse de l’API', () => {
  it('développement : l’adresse du PC qui sert l’application, port de Nginx', () => {
    expect(resolveApiOrigin(undefined, '192.168.1.105:8081')).toBe('http://192.168.1.105:8080');
  });

  it('une adresse imposée reste prioritaire (production)', () => {
    expect(resolveApiOrigin('https://cabinet.example.ma/', '192.168.1.105:8081')).toBe('https://cabinet.example.ma');
    expect(resolveApiOrigin('', '192.168.1.105:8081')).toBe('http://192.168.1.105:8080');
  });

  it('sans information : poste local', () => {
    expect(resolveApiOrigin(undefined, undefined)).toBe('http://localhost:8080');
  });
});
