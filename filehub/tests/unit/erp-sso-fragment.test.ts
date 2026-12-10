import assert from "node:assert/strict";
import test from "node:test";
import { consumeErpSsoFragment } from "../../app/erp-sso.js";

test("ERP ticket is consumed from the fragment and removed before validation or submission", () => {
  const token = `${"h".repeat(30)}.${"p".repeat(80)}.${"s".repeat(43)}`;
  const changes: unknown[][] = [];
  const history = { replaceState: (...args: unknown[]) => { changes.push(args); } };
  assert.equal(consumeErpSsoFragment({ hash: `#erp-sso=${token}`, pathname: "/", search: "?view=documents" }, history), token);
  assert.deepEqual(changes, [[null, "", "/?view=documents"]]);
  for (const hash of ["#erp-sso=%ZZ", "#erp-sso=", `#erp-sso=${"x".repeat(4097)}`, "#erp-sso=not-a-ticket"]) {
    assert.throws(() => consumeErpSsoFragment({ hash, pathname: "/", search: "" }, history), /ERP giriş bağlantısı geçersiz/);
    assert.deepEqual(changes.at(-1), [null, "", "/"]);
  }
});

test("ordinary fragments do not trigger ERP login or change the URL", () => {
  const history = { replaceState: () => { throw new Error("must not be called"); } };
  for (const hash of ["", "#documents", "#erp-sso-other=abc"]) {
    assert.equal(consumeErpSsoFragment({ hash, pathname: "/", search: "" }, history), null);
  }
});
