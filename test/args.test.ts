import { describe, expect, it } from "vitest";
import { parseArguments, tryRepairJson } from "../src/core/args.js";

describe("parseArguments", () => {
  it("разбирает валидный JSON", () => {
    expect(parseArguments('{"path":"src/main.ts"}')).toEqual({ path: "src/main.ts" });
  });

  it("чинит висячие запятые", () => {
    expect(parseArguments('{"a":1,"b":[1,2,],}')).toEqual({ a: 1, b: [1, 2] });
  });

  it("возвращает _raw и _error на невалидном JSON вместо исключения", () => {
    const parsed = parseArguments('{"path": "unterminated');
    expect(parsed._error).toBe("invalid JSON");
    expect(parsed._raw).toBe('{"path": "unterminated');
  });

  it("пустой объект остаётся пустым объектом", () => {
    expect(parseArguments("{}")).toEqual({});
  });
});

describe("tryRepairJson", () => {
  it("не трогает корректный JSON", () => {
    const valid = '{"a":1}';
    expect(tryRepairJson(valid)).toBe(valid);
  });
});
