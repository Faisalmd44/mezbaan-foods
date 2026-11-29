export type CustomerTxType = 'UDHAAR' | 'PAYMENT';

export interface CustomerKhataTx {
  id: number;
  customerName: string;
  phone?: string;
  type: CustomerTxType;
  amount: number;
  description: string;
  dateStr: string;
  timestamp: number;
}

const CUST_KHATA_KEY = 'mezbaan_customer_khata_tx';

export function loadCustomerKhata(): CustomerKhataTx[] {
  try {
    const raw = localStorage.getItem(CUST_KHATA_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveCustomerKhata(list: CustomerKhataTx[]): void {
  localStorage.setItem(CUST_KHATA_KEY, JSON.stringify(list));
}

export function getTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addCustomerKhataTx(
  customerName: string,
  type: CustomerTxType,
  amount: number,
  description: string,
  phone?: string,
  dateStr?: string
): CustomerKhataTx {
  const all = loadCustomerKhata();
  const tx: CustomerKhataTx = {
    id: Date.now() + Math.floor(Math.random() * 1000),
    customerName: customerName.trim(),
    phone: phone?.trim() || '',
    type,
    amount,
    description,
    dateStr: dateStr || getTodayStr(),
    timestamp: Date.now()
  };
  all.unshift(tx);
  saveCustomerKhata(all);
  return tx;
}

export function deleteCustomerKhataTx(id: number): void {
  saveCustomerKhata(loadCustomerKhata().filter((t) => t.id !== id));
}

export function clearCustomerAccount(customerName: string): void {
  const key = customerName.trim().toLowerCase();
  saveCustomerKhata(loadCustomerKhata().filter((t) => t.customerName.trim().toLowerCase() !== key));
}
