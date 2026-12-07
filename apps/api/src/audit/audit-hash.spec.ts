import { AUDIT_GENESIS, auditHash, canonicalJson, sanitizeForAudit } from './audit-hash';

const base = {
  clubId: 'c1',
  actorId: 'u1',
  action: 'staff.create',
  targetType: 'staff',
  targetId: 's1',
  data: { body: { b: 1, a: 'x' } },
  reason: null,
  ip: '1.2.3.4',
  suspicious: true,
  createdAt: new Date('2026-12-07T10:00:00.123Z'),
};

describe('audit hash', () => {
  it("kalit tartibiga bog'liq emas", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(auditHash(AUDIT_GENESIS, base)).toBe(
      auditHash(AUDIT_GENESIS, { ...base, data: { body: { a: 'x', b: 1 } } }),
    );
  });

  it("har bir maydon va oldingi hash o'zgarsa — hash o'zgaradi", () => {
    const h = auditHash(AUDIT_GENESIS, base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(auditHash('1'.repeat(64), base)).not.toBe(h);
    expect(auditHash(AUDIT_GENESIS, { ...base, action: 'staff.remove' })).not.toBe(h);
    expect(auditHash(AUDIT_GENESIS, { ...base, data: { body: { a: 'y', b: 1 } } })).not.toBe(h);
    expect(
      auditHash(AUDIT_GENESIS, { ...base, createdAt: new Date(base.createdAt.getTime() + 1) }),
    ).not.toBe(h);
  });

  it('maxfiy maydonlarni yashiradi va BigInt/uzun satrni tozalaydi', () => {
    expect(
      sanitizeForAudit({
        password: 'p',
        pin: '1234',
        agentPin: '0000',
        nested: { enrollToken: 't', amount: 5n },
        note: 'x'.repeat(400),
      }),
    ).toEqual({
      password: '***',
      pin: '***',
      agentPin: '***',
      nested: { enrollToken: '***', amount: '5' },
      note: 'x'.repeat(300) + '…',
    });
  });
});
