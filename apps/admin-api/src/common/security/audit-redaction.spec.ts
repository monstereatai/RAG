import { redactAuditJson, redactAuditText } from './audit-redaction';

describe('admin-api audit-redaction', () => {
  it('redacts credentials and contact info in text', () => {
    expect(redactAuditText('Bearer abc.def.ghi contact a@b.com')).toContain(
      '[credential]',
    );
    expect(redactAuditText('call 13800138000')).toContain('[phone]');
  });

  it('redacts sensitive object keys before audit persistence', () => {
    const json = redactAuditJson({
      password: 'secret',
      note: 'ok',
      Authorization: 'Bearer xyz',
    });
    expect(json).toContain('[redacted]');
    expect(json).not.toContain('secret');
    expect(json).not.toContain('Bearer xyz');
    expect(json).toContain('"note":"ok"');
  });
});
