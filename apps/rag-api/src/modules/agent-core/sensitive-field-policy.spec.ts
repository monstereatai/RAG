import {
  maskSensitiveField,
  projectEntityFields,
} from './sensitive-field-policy';

describe('sensitive-field-policy (O02.03)', () => {
  it('masks secret and restricted fields by action', () => {
    expect(maskSensitiveField('apiKey', 'sk-live', 'list').value).toBe(
      '[secret]',
    );
    expect(maskSensitiveField('phone', '13800138000', 'list').masked).toBe(
      true,
    );
    expect(maskSensitiveField('phone', '13800138000', 'read').masked).toBe(
      false,
    );
  });

  it('projects entity columns for list vs read', () => {
    const entity = {
      id: 'u-1',
      phone: '13800138000',
      apiKey: 'sk',
      name: 'Ada',
    };
    expect(projectEntityFields(entity, 'list')).toEqual({
      id: 'u-1',
      phone: '[redacted]',
      apiKey: '[secret]',
      name: 'Ada',
    });
    expect(projectEntityFields(entity, 'read').phone).toBe('13800138000');
  });
});
