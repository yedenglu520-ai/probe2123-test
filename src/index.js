import { DurableObject } from "cloudflare:workers";

export class Probe extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;

    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS t (
        id TEXT PRIMARY KEY,
        status TEXT,
        rev INTEGER,
        note TEXT,
        exp INTEGER
      );

      CREATE INDEX IF NOT EXISTS i1
      ON t(status, exp);
    `);
  }

  run(label, sql) {
    const cursor = this.sql.exec(sql);
    const before = cursor.rowsWritten;
    const rows = cursor.toArray();

    return {
      label,
      rowsWritten_before: before,
      rowsWritten_after: cursor.rowsWritten,
      returned_rows: rows.length,
      returned_data: rows
    };
  }

  async fetch() {
    const out = [];

    this.sql.exec("DELETE FROM t");
    this.sql.exec(`
      INSERT INTO t
      VALUES ('a', 'p', 1, 'x', 100)
    `);

    out.push(this.run("1. 非索引列更新",
      "UPDATE t SET note='y' WHERE id='a'"));

    out.push(this.run("2. 索引列变化",
      "UPDATE t SET status='q' WHERE id='a'"));

    out.push(this.run("3. 索引列更新为相同值",
      "UPDATE t SET status='q' WHERE id='a'"));

    out.push(this.run("4. CAS条件不匹配",
      "UPDATE t SET rev=2 WHERE id='a' AND rev=999"));

    out.push(this.run("5. RETURNING成功",
      "UPDATE t SET status='r', rev=2 WHERE id='a' AND rev=1 RETURNING id"));

    out.push(this.run("6. RETURNING失败",
      "UPDATE t SET rev=3 WHERE id='a' AND rev=999 RETURNING id"));

    out.push(this.run("7. 两个索引列同时变化",
      "UPDATE t SET status='s', exp=200 WHERE id='a'"));

    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE t SET note='committed' WHERE id='a'");
      return { error: "fake_conflict" };
    });

    out.push({
      label: "8. transactionSync返回错误对象后",
      note: this.sql.exec(
        "SELECT note FROM t WHERE id='a'"
      ).one().note
    });

    return Response.json(out);
  }
}

export default {
  async fetch(request, env) {
    const id = env.PROBE.idFromName("probe-test");
    const stub = env.PROBE.get(id);
    return stub.fetch(request);
  }
};
