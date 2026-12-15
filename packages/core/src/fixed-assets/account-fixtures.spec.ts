import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Fixed assets shipped broken because tests inserted accounts the product itself could not create.
describe("fixed-asset tests build accounts the way a customer does", () => {
  it("never inserts an account directly", () => {
    const folder = join(process.cwd(), "src", "fixed-assets");
    const offenders = readdirSync(folder)
      .filter((file) => file.endsWith(".spec.ts") && file !== "account-fixtures.spec.ts")
      .filter((file) => /\.account\.(create|createMany|upsert)\b/.test(readFileSync(join(folder, file), "utf8")));
    expect(offenders).toEqual([]);
  });
});
