import { describe, expect, it } from 'vitest';
import { externalFile, parseCredentialDocument } from '../private-environment';
describe('Entrada de credenciales sin logs', () => {
  it('interpreta el documento de TI sin incluir otros parámetros en la contraseña', () => {
    const input = new TextEncoder().encode(
      'HOST: localhost\nContraseña: ficticia:solo=prueba\nDATABASE: costos_test',
    );
    expect(parseCredentialDocument(input)).toBe('ficticia:solo=prueba');
  });
  it('rechaza etiquetas ausentes o ambiguas sin repetir su contenido', () => {
    for (const input of ['información privada', 'PASSWORD: primero\nPASSWORD: segundo']) {
      expect(() => parseCredentialDocument(new TextEncoder().encode(input))).toThrow(
        'CREDENTIAL_FORMAT_UNSUPPORTED',
      );
    }
  });
  it('rechaza usar archivos del repositorio para credenciales o CA', () => {
    expect(() => externalFile('package.json')).toThrow('SECRET_FILE_MUST_BE_EXTERNAL');
  });
});
