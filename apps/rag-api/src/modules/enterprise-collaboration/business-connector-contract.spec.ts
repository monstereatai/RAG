import {
  ConnectorCredentialVault,
  assertConnectorSecretsHosted,
  listConnectorsByKind,
  mapExternalFields,
  probeConnectorHealthFixture,
  redactConnectorSecretRef,
} from './business-connector-contract';

describe('business-connector-contract (F13/C06)', () => {
  it('inventories known connectors and maps fields without exposing secrets', () => {
    const shops = listConnectorsByKind('shop');
    expect(shops[0]?.auth.secretEnv).toBeTruthy();
    assertConnectorSecretsHosted(shops[0]!);
    expect(
      mapExternalFields(shops[0]!, { shop_id: 's1', sale_amount: 9 }),
    ).toEqual({ shopId: 's1', amount: 9 });
  });

  it('marks live ERP/CRM health blocked without accounts', () => {
    const fakeErp = {
      ...listConnectorsByKind('shop')[0]!,
      connectorId: 'erp.demo',
      kind: 'erp' as const,
    };
    expect(probeConnectorHealthFixture(fakeErp, 'live').errorCode).toBe(
      'live_account_missing',
    );
    expect(probeConnectorHealthFixture(fakeErp, 'mock').ok).toBe(true);
  });

  it('C06 vault binds secret refs, rotates, disables, and audits', () => {
    const vault = new ConnectorCredentialVault();
    expect(() =>
      vault.upsert(
        {
          connectorId: 'ecommerce.shop',
          tenantId: 't1',
          secretRef: 'plain-key',
          enabled: true,
          fieldMappings: [{ external: 'shop_id', internal: 'shopId' }],
        },
        'admin',
      ),
    ).toThrow('credential_must_be_ref');

    const bound = vault.upsert(
      {
        connectorId: 'ecommerce.shop',
        tenantId: 't1',
        secretRef: 'secret://shop-abc123',
        enabled: true,
        fieldMappings: [{ external: 'shop_id', internal: 'shopId' }],
      },
      'admin',
    );
    expect(bound.version).toBe(1);
    vault.upsert(
      {
        connectorId: 'ecommerce.shop',
        tenantId: 't1',
        secretRef: 'secret://shop-xyz999',
        enabled: true,
        fieldMappings: [{ external: 'shop_id', internal: 'shopId' }],
      },
      'admin',
    );
    vault.setEnabled('t1', 'ecommerce.shop', false, 'admin');
    expect(vault.healthCheck('t1', 'ecommerce.shop', 'mock').errorCode).toBe(
      'connector_disabled',
    );
    const diag = vault.diagnose('t1', 'ecommerce.shop');
    expect(diag.secretRefRedacted).toBe(
      redactConnectorSecretRef('secret://shop-xyz999'),
    );
    expect(diag.version).toBe(2);
    expect(vault.listAudit().length).toBeGreaterThanOrEqual(3);
  });
});
