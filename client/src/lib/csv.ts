import type { Network, Recipient, Unit } from "./types";
import { isValidAddress } from "./validation";

export function parseRecipientsCsv(
  text: string,
  network: Network,
  defaultUnit: Unit = "SATS",
) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const errors: string[] = [];
  const recipients: Recipient[] = [];
  let unit: Unit = defaultUnit;
  let start = 0;

  if (lines.length && /address/i.test(lines[0]) && /amount/i.test(lines[0])) {
    const h = lines[0].toLowerCase();
    if (h.includes("btc")) unit = "BTC";
    else if (h.includes("sat")) unit = "SATS";
    start = 1;
  }

  for (let i = start; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim());
    if (cols.length < 2) {
      errors.push(`Line ${i + 1}: expected address,amount[,label]`);
      continue;
    }
    const [address, amount, label] = cols;
    const chk = isValidAddress(address, network);
    if (!chk.valid) {
      errors.push(`Line ${i + 1}: ${chk.error}`);
      continue;
    }
    recipients.push({
      id: `csv-${i}-${Date.now()}`,
      address,
      amount,
      unit,
      label: label || undefined,
    });
  }
  return { recipients, errors };
}
