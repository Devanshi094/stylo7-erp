// GST helpers: GSTIN validation, place of supply split, default HSN/rate rules.
// Default HSN/rates are EDITABLE DEFAULTS for apparel — confirm with the client's CA before real filing.

export const STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland',
  '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand',
  '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman & Nicobar', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Checksum char for the first 14 chars of a GSTIN. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]);
    if (v < 0) return '?';
    const prod = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export function validateGstin(g: string): { valid: boolean; reason?: string; stateCode?: string } {
  const s = (g ?? '').trim().toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) return { valid: false, reason: 'Format must be 2 digits + PAN (10) + entity + Z + checksum' };
  const state = s.slice(0, 2);
  if (!STATE_CODES[state]) return { valid: false, reason: `Unknown state code ${state}` };
  if (gstinCheckChar(s.slice(0, 14)) !== s[14]) return { valid: false, reason: 'Checksum mismatch' };
  return { valid: true, stateCode: state };
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface TaxSplit { cgst: number; sgst: number; igst: number }
/** Intra-state -> CGST+SGST (half each); inter-state -> IGST. Remainder paise go to SGST so the parts sum exactly. */
export function splitTax(tax: number, supplierState: string, placeOfSupply: string): TaxSplit {
  tax = round2(tax);
  if (!supplierState || !placeOfSupply || supplierState === placeOfSupply) {
    const cgst = round2(tax / 2);
    return { cgst, sgst: round2(tax - cgst), igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: tax };
}

export interface HsnRule { hsn: string; rate: number; note: string }
/**
 * Default HSN + GST slab for the demo categories. Apparel slab (post 22-Sep-2025): up to Rs 2,500 per piece 5%, above 18%.
 * Demo vouchers (Apr-Sep 2025) were generated at a flat 5%, so imported history keeps 5%.
 */
export function defaultHsn(category: string | null, groupName: string | null): HsnRule {
  switch (category) {
    case 'Lower': return { hsn: '6103', rate: 5, note: 'Knitted trousers/track pants (editable)' };
    case 'Shorts': return { hsn: '6103', rate: 5, note: 'Knitted shorts (editable)' };
    case 'Capri': return { hsn: '6104', rate: 5, note: 'Knitted capri/women trousers (editable)' };
    case 'Packing': return { hsn: '3923', rate: 18, note: 'Packing articles of plastics/cartons (editable)' };
    case 'Scrap': return { hsn: '6310', rate: 5, note: 'Textile waste/rags (editable)' };
    case 'WIP': return { hsn: '6103', rate: 5, note: 'WIP follows finished good (editable)' };
    case 'Raw Material':
      if (groupName === 'Fabric') return { hsn: '6006', rate: 5, note: 'Knitted fabric (editable)' };
      if (groupName === 'Elastic and Trims') return { hsn: '5806', rate: 5, note: 'Elastic/narrow fabrics (editable)' };
      return { hsn: '5204', rate: 5, note: 'Thread / labels (editable)' };
    default: return { hsn: '', rate: 5, note: 'unclassified' };
  }
}

/** GST slab for new apparel sales by unit price (post 22-Sep-2025 slab). */
export function apparelRateForPrice(unitPrice: number): number {
  return unitPrice <= 2500 ? 5 : 18;
}

/** Deterministic synthetic place-of-supply for demo parties (they carry no state in the dataset). */
export function syntheticState(ledgerId: string): string {
  const n = parseInt(ledgerId.replace(/\D/g, ''), 10) || 0;
  const pool = ['27', '27', '27', '24', '29', '07', '33', '27'];
  return pool[n % pool.length];
}
