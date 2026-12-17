import { expect, test } from "vitest";
import { CLIENT_NAME } from "../src/index.js";

test("the package names itself", () => {
  expect(CLIENT_NAME).toBe("@clockgrove/text");
});
