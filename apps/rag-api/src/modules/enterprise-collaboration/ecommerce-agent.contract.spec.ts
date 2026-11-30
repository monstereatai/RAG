import {
  commerceSaleText,
  parseCommerceSaleText,
} from './ecommerce-agent.contract';

describe('ecommerce sale text', () => {
  const context = {
    requestId: '4d93abe7-be93-4430-bff0-d09094b49c6a',
    shopId: 'shop',
    expectedSourceId: 'version',
  };
  const parse = (currency: string, text: string) =>
    parseCommerceSaleText(
      commerceSaleText.parse({ ...context, currency, text }),
    );

  it('converts decimal money by currency without floating point arithmetic', () => {
    expect(
      parse('CNY', '补录销售 编号 S1 日期 2026-11-27 金额 -12.09 数量 2'),
    ).toMatchObject({
      operation: 'create_sales',
      sale: { id: 'S1', amountMinor: -1209, quantity: 2 },
    });
    expect(
      parse('JPY', '修改销售 编号 S1 日期 2026-11-27 金额 1209 数量 2'),
    ).toMatchObject({ operation: 'update_sales', sale: { amountMinor: 1209 } });
    expect(
      parse('KWD', '录入销售 编号 S1 日期 2026-11-27 金额 12.009 数量 1'),
    ).toMatchObject({ sale: { amountMinor: 12009 } });
  });

  it('requires all fields, a real calendar date, and supported currency precision', () => {
    expect(
      parse('CNY', '录入销售 编号 S1 日期 2026-11-27 金额 12.50'),
    ).toBeNull();
    expect(
      parse('CNY', '录入销售 编号 S1 日期 2026-02-30 金额 12.50 数量 2'),
    ).toBeNull();
    expect(
      parse('JPY', '录入销售 编号 S1 日期 2026-11-27 金额 12.50 数量 2'),
    ).toBeNull();
    expect(
      parse(
        'CNY',
        '录入销售 编号 S1 日期 2026-11-27 金额 9999999999999 数量 2',
      ),
    ).toBeNull();
  });
});
