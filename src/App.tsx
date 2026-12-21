import { syncBillToGoogleSheet } from './utils/googleSheetSync';
import { useState, useEffect } from 'react';
import {
  AppScreen,
  Category,
  MenuItem,
  Staff, StaffRole,
  BillWithItems,
  ReceiptData,
  PaymentMode,
  CartLine
} from './types';
import {
  getCategories,
  getMenuItems,
  saveMenuItems,
  getStaffList,
  saveStaffList,
  getCurrentStaffId,
  saveCurrentStaffId,
  getBills,
  createBillTransaction,
  seedMenu
} from './data/storage';
import { Navigation } from './components/Navigation';
import { AiAssistantModal } from './components/AiAssistantModal';
import { PosScreen } from './components/PosScreen';
import { SalesScreen } from './components/SalesScreen';
import { MenuManageScreen } from './components/MenuManageScreen';
import { StaffScreen } from './components/StaffScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { ReceiptModal } from './components/ReceiptModal';
import { BluetoothPrinterModal } from './components/BluetoothPrinterModal';

export function App() {
  const [currentScreen, setCurrentScreen] = useState<AppScreen>('POS');
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [currentStaffId, setCurrentStaffId] = useState<number>(1);
  const [bills, setBills] = useState<BillWithItems[]>([]);
  useEffect(() => {
    const onBillsUpdated = (ev: Event) => {
      const custom = ev as CustomEvent;
      if (Array.isArray(custom.detail)) {
        setBills(custom.detail);
      } else {
        try {
          const raw = localStorage.getItem("mezban_bills");
          if (raw) setBills(JSON.parse(raw));
        } catch {}
      }
    };
    window.addEventListener("mezbaan-bills-updated", onBillsUpdated);
    return () => window.removeEventListener("mezbaan-bills-updated", onBillsUpdated);
  }, []);
  const [lastReceipt, setLastReceipt] = useState<ReceiptData | null>(null);
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState<boolean>(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);

  // Initialize data from storage
  useEffect(() => {
    const cats = getCategories();
    const items = getMenuItems();
    const staff = getStaffList();
    const staffId = getCurrentStaffId();
    const savedBills = getBills();

    setCategories(cats);
    setMenuItems(items);
    setStaffList(staff);
    setCurrentStaffId(staffId);
    setBills(savedBills);
  }, []);

  const currentStaff = staffList.find(s => s.id === currentStaffId) || {
    id: 1,
    name: 'Admin',
    pin: '1234',
    role: 'ADMIN',
    isActive: true
  };

  // Staff handlers
  const handleSwitchStaff = (staff: Staff) => {
    setCurrentStaffId(staff.id);
    saveCurrentStaffId(staff.id);
  };

  useEffect(() => {
    const hasCashier2 = staffList.some((s) => s.name.trim().toLowerCase() === 'cashier 2');
    if (hasCashier2) {
      const cleaned = staffList.filter((s) => s.name.trim().toLowerCase() !== 'cashier 2');
      setStaffList(cleaned);
      saveStaffList(cleaned);
    }
  }, []);

  const handleDeleteStaff = (staffId: number) => {
    if (staffList.length <= 1) return;
    const updated = staffList.filter((s) => s.id !== staffId);
    setStaffList(updated);
    saveStaffList(updated);
    if (currentStaff.id === staffId && updated[0]) {
      setCurrentStaffId(updated[0].id);
      saveCurrentStaffId(updated[0].id);
    }
  };

  const handleAddStaff = (name: string, pin: string, role: StaffRole, joiningDate?: string, monthlySalary?: number) => {
    const newStaff: Staff = {
      id: Date.now(),
      name,
      pin,
      role,
      isActive: true,
      joiningDate: joiningDate || undefined,
      monthlySalary: monthlySalary && monthlySalary > 0 ? monthlySalary : 0
    };
    const updated = [...staffList, newStaff];
    setStaffList(updated);
    saveStaffList(updated);
  };

  const handleUpdateStaff = (updatedStaff: Staff) => {
    const updated = staffList.map((s) => (s.id === updatedStaff.id ? updatedStaff : s));
    setStaffList(updated);
    saveStaffList(updated);
  };

  // Menu item handlers
  const handleToggleAvailability = (itemId: number) => {
    const updated = menuItems.map(item => {
      if (item.id === itemId) {
        const nextAvail = !item.isAvailable;
        return {
          ...item,
          isAvailable: nextAvail,
          // If turning on availability but stock is 0, give it at least 5 units
          stockQuantity: nextAvail && (item.stockQuantity === 0 || item.stockQuantity === undefined)
            ? 5
            : item.stockQuantity
        };
      }
      return item;
    });
    setMenuItems(updated);
    saveMenuItems(updated);
  };

  const handleDeleteItem = (itemId: number) => {
    setMenuItems((prev) => {
      const updated = prev.filter((item) => item.id !== itemId);
      try {
        saveMenuItems(updated);
      } catch {
        try {
          localStorage.setItem('mezbaan_menu_items', JSON.stringify(updated));
        } catch {}
      }
      return updated;
    });
  };

  const handleUpdateStock = (itemId: number, newStock: number) => {
    const clamped = Math.max(0, newStock);
    const updated = menuItems.map(item =>
      item.id === itemId
        ? {
            ...item,
            stockQuantity: clamped,
            isAvailable: clamped > 0 ? item.isAvailable : false
          }
        : item
    );
    setMenuItems(updated);
    saveMenuItems(updated);
  };

  const handleAddItem = (
    categoryId: number,
    name: string,
    price: number,
    isVeg: boolean,
    stockQuantity: number = 20,
    imageUrl?: string
  ) => {
    const newItem: MenuItem = {
      id: Date.now(),
      categoryId,
      name,
      price,
      isVeg,
      isAvailable: stockQuantity > 0,
      sortOrder: menuItems.length,
      stockQuantity,
      imageUrl: imageUrl?.trim() ? imageUrl.trim() : undefined
    };
    const updated = [...menuItems, newItem];
    setMenuItems(updated);
    saveMenuItems(updated);
  };

  const handleResetOfficialMenu = () => {
    const seeded = seedMenu(true);
    setCategories(seeded.categories);
    setMenuItems(seeded.menuItems);
    setBills(getBills());
  };

  // Order transaction handler
  const handleCreateOrder = (
    subtotal: number,
    taxRate: number,
    taxAmount: number,
    discountAmount: number,
    totalAmount: number,
    paymentMode: PaymentMode,
    cashReceived: number | null,
    changeGiven: number | null,
    staffName: string,
    cartLines: CartLine[],
    customerName?: string
  ): ReceiptData => {
    const receipt = createBillTransaction(
      subtotal,
      taxRate,
      taxAmount,
      discountAmount,
      totalAmount,
      paymentMode,
      cashReceived,
      changeGiven,
      staffName,
      cartLines,
      customerName
    );

    // Refresh live bills state
    setBills(getBills());

    // Deduct stock for ordered items
    const updatedMenu = menuItems.map(item => {
      const line = cartLines.find(l => l.itemId === item.id);
      if (line) {
        const currentStock = item.stockQuantity ?? 15;
        const remaining = Math.max(0, currentStock - line.quantity);
        return {
          ...item,
          stockQuantity: remaining,
          isAvailable: remaining > 0 ? item.isAvailable : false
        };
      }
      return item;
    });
    setMenuItems(updatedMenu);
    saveMenuItems(updatedMenu);

    // Refresh bills list from storage
    setBills(getBills());
    syncBillToGoogleSheet(receipt);
    return receipt;
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col font-sans">
      {/* Top Header & Bottom Navigation */}
      <Navigation
        currentScreen={currentScreen}
        onNavigate={setCurrentScreen}
        currentStaff={currentStaff}
        onOpenPrinterModal={() => setIsPrinterModalOpen(true)}
        onOpenAiModal={() => setIsAiModalOpen(true)}
      />

      {/* Screen Views */}
      <main className="flex-1 flex flex-col overflow-hidden">
        {currentScreen === 'POS' && (
          <PosScreen
            categories={categories}
            menuItems={menuItems}
            staffList={staffList}
            currentStaff={currentStaff}
            onOrderPlaced={(receipt) => setLastReceipt(receipt)}
            createOrderTransaction={handleCreateOrder}
          />
        )}

        {currentScreen === 'SALES' && (
          <SalesScreen
            bills={getBills()}
            onSelectReceipt={(receipt) => setLastReceipt(receipt)}
          />
        )}

        {currentScreen === 'MENU' && (
          <MenuManageScreen
            categories={categories}
            menuItems={menuItems}
            onToggleAvailability={handleToggleAvailability}
            onAddItem={handleAddItem}
            onDeleteItem={handleDeleteItem}
            onUpdateStock={handleUpdateStock}
            onResetOfficialMenu={handleResetOfficialMenu}
          />
        )}

        {currentScreen === 'STAFF' && (
          <StaffScreen
            staffList={staffList}
            currentStaff={currentStaff}
            onSwitchStaff={handleSwitchStaff}
            onAddStaff={handleAddStaff}
            onUpdateStaff={handleUpdateStaff}
            onDeleteStaff={handleDeleteStaff}
          />
        )}

        {currentScreen === 'SETTINGS' && (
          <SettingsScreen
            currentStaff={currentStaff}
            onOpenPrinterModal={() => setIsPrinterModalOpen(true)}
            onResetOfficialMenu={handleResetOfficialMenu}
          />
        )}
      </main>

      {/* Thermal Receipt Modal */}
      {lastReceipt && (
        <ReceiptModal
          receipt={lastReceipt}
          onDismiss={() => setLastReceipt(null)}
          onNewSale={() => setLastReceipt(null)}
        />
      )}

      {/* Bluetooth Thermal Printer Manager Modal */}
      <BluetoothPrinterModal
        isOpen={isPrinterModalOpen}
        onClose={() => setIsPrinterModalOpen(false)}
      />
      {isAiModalOpen && (
        <AiAssistantModal
          isOpen={isAiModalOpen}
          onClose={() => setIsAiModalOpen(false)}
          bills={bills}
          menuItems={menuItems}
          staffList={staffList}
          onBillCreated={() => setBills(getBills())}
        />
      )}
    </div>
  );
}

export default App;
