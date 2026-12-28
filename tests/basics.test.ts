import { describe, expect, it } from "vitest";
import { parseAmount, showAmount } from "@/lib/amount";
import { parsePayoutCsv } from "@/lib/csv";
import { claimHash, claimToken, decodeLink, encodeLink, linkUrl, newId, newSeed, type ClaimLink } from "@/lib/link";

const link: ClaimLink = { v: 1, id: newId(), seed: newSeed(), chainId: 56, symbol: "USDC", decimals: 18, amount: "1500000000000000000", note: "Diseño, août 🎉" };

describe("amounts", () => {
  it("accepts exact positive decimals only", () => {
    expect(parseAmount("1.5", 6)).toBe(1_500_000n);
    for (const bad of ["", "0", "-1", "1e3", "1,000", "1.0000001", "abc", "."]) expect(parseAmount(bad, 6)).toBeUndefined();
  });
  it("never rounds up", () => {
    expect(showAmount(1_999_999_999n, 6)).toBe("1,999.9999");
    expect(showAmount(1_500_000n, 6)).toBe("1.50");
    expect(showAmount(2_000_000n, 6)).toBe("2");
  });
});

describe("claim links", () => {
  it("round-trips, including non-ASCII notes", () => expect(decodeLink(`#${encodeLink(link)}`)).toEqual(link));
  it("keeps the payload in the fragment", () => {
    const url = new URL(linkUrl("https://priclaim.example", link));
    expect(url.pathname + url.search).toBe("/claim");
  });
  it("rejects damaged links", () => {
    expect(decodeLink("")).toBeUndefined();
    expect(decodeLink(encodeLink(link).slice(0, -9))).toBeUndefined();
  });
  it("does not reveal the seed through the token or its hash", () => {
    const token = claimToken(link.seed);
    expect(new Set([link.seed, token, claimHash(token)]).size).toBe(3);
  });
});

describe("CSV", () => {
  it("reads quoted fields in any column order", () =>
    expect(parsePayoutCsv('amount,label,note\r\n12.5,"Okafor, Ada","Said ""thanks"""\r\n', 6)).toEqual([{ amount: "12.5", label: "Okafor, Ada", note: 'Said "thanks"' }]));
  it("names the row that is wrong", () => expect(() => parsePayoutCsv("label,amount\nA,1\nB,x", 6)).toThrow("Row 3"));
  it("requires a header and limits size", () => {
    expect(() => parsePayoutCsv("Ada,10", 6)).toThrow("header");
    expect(() => parsePayoutCsv("amount\n" + "1\n".repeat(11), 6)).toThrow("up to 10");
  });
});
