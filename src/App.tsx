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
import { PosScreen, type BillingPrefill } from './components/PosScreen';
import { toCartLines, type BillDraft } from './voice/draft';
import { HomeScreen } from './components/HomeScreen';
import { SalesScreen } from './components/SalesScreen';
import { MenuManageScreen } from './components/MenuManageScreen';
import { StaffScreen } from './components/StaffScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { ReceiptModal } from './components/ReceiptModal';
import { BluetoothPrinterModal } from './components/BluetoothPrinterModal';
import { AuthRoot, useAuthState } from './components/auth/AuthRoot';
import { authController } from './auth/authController';
import { migratePlainPins, removeCredential, setStaffPin } from './auth/credentials';
import { isValidPinFormat } from './auth/pinHash';
import { can, canOpenScreen, firstAllowedScreen } from './auth/permissions';
import { appendAudit } from './audit/audit';

export function App() {
  // Phase 6b: open on the Home dashboard (people who can't see sales go to their first allowed screen).
  const [currentScreen, setCurrentScreen] = useState<AppScreen>('HOME');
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
        setBills(getBills());
      }
    };
    window.addEventListener("mezbaan-bills-updated", onBillsUpdated);
    return () => window.removeEventListener("mezbaan-bills-updated", onBillsUpdated);
  }, []);
  const [lastReceipt, setLastReceipt] = useState<ReceiptData | null>(null);
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState<boolean>(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(false);
  // Phase 7a: AI draft handed to Billing.
  const [billingPrefill, setBillingPrefill] = useState<BillingPrefill | null>(null);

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

    // Phase 3: convert any plain-text PINs to salted hashes, then show the lock screen.
    migratePlainPins()
      .catch((err) => console.error('[auth] PIN conversion failed', err))
      .finally(() => {
        const converted = getStaffList();
        setStaffList(converted);
        authController.start(converted, staffId);
      });
  }, []);

  const auth = useAuthState();
  const actor = auth.actor;

  // Keep the lock screen / permissions in step with staff changes.
  useEffect(() => {
    if (authController.getState().ready) authController.setStaff(staffList);
  }, [staffList]);

  // Signed-in person drives "current staff" and which screens are open.
  useEffect(() => {
    if (!actor) return;
    setCurrentStaffId(actor.id);
    saveCurrentStaffId(actor.id);
    setCurrentScreen((screen) => (canOpenScreen(actor, screen) ? screen : firstAllowedScreen(actor)));
  }, [actor]);

  const navigate = async (screen: AppScreen) => {
    if (!canOpenScreen(actor, screen)) return;
    if (screen === 'SETTINGS' && !(await authController.requirePermission('settings', 'opening Settings'))) return;
    setCurrentScreen(screen);
  };

  const currentStaff: Staff = actor ?? staffList.find(s => s.id === currentStaffId) ?? {
    id: 1,
    name: 'Admin',
    role: 'ADMIN',
    isActive: true
  };

  // Staff handlers (Phase 3: switching asks for the PIN; changes need an Admin PIN)
  const handleSwitchStaff = (staff: Staff) => {
    authController.openSwitch(staff);
  };

  const handleDeleteStaff = async (staffId: number) => {
    if (staffList.length <= 1) return;
    if (!(await authController.requirePermission('staff.manage', 'removing staff'))) return;
    const removed = staffList.find((s) => s.id === staffId);
    const updated = staffList.filter((s) => s.id !== staffId);
    setStaffList(updated);
    saveStaffList(updated);
    removeCredential(staffId);
    appendAudit('staff.remove', { target: removed?.name, details: { staffId, role: removed?.role } });
  };

  const handleAddStaff = async (name: string, pin: string, role: StaffRole, joiningDate?: string, monthlySalary?: number) => {
    if (!(await authController.requirePermission('staff.manage', 'adding staff'))) return;
    const newStaff: Staff = {
      id: Date.now(),
      name,
      role,
      isActive: true,
      joiningDate: joiningDate || undefined,
      monthlySalary: monthlySalary && monthlySalary > 0 ? monthlySalary : 0
    };
    // The PIN the Admin types is temporary: the person must choose their own on first use.
    await setStaffPin(newStaff.id, isValidPinFormat(pin) ? pin : '0000', true);
    const updated = [...getStaffList(), newStaff];
    setStaffList(updated);
    saveStaffList(updated);
    appendAudit('staff.add', { target: name, details: { staffId: newStaff.id, role, monthlySalary: newStaff.monthlySalary } });
  };

  const handleUpdateStaff = async (updatedStaff: Staff) => {
    if (!(await authController.requirePermission('staff.manage', 'editing staff'))) return;
    const before = staffList.find((s) => s.id === updatedStaff.id);
    const { pin: _pin, ...clean } = updatedStaff;
    const updated = staffList.map((s) => (s.id === updatedStaff.id ? (clean as Staff) : s));
    setStaffList(updated);
    saveStaffList(updated);
    appendAudit('staff.edit', {
      target: updatedStaff.name,
      details: {
        staffId: updatedStaff.id,
        monthlySalary: { from: before?.monthlySalary ?? 0, to: updatedStaff.monthlySalary ?? 0 },
        joiningDate: { from: before?.joiningDate ?? null, to: updatedStaff.joiningDate ?? null }
      }
    });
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
    const changed = updated.find((i) => i.id === itemId);
    if (changed) appendAudit('menu.availability', { target: changed.name, details: { itemId, available: changed.isAvailable } });
  };

  const handleDeleteItem = (itemId: number) => {
    const removed = menuItems.find((i) => i.id === itemId);
    if (removed) appendAudit('menu.delete', { target: removed.name, amount: removed.price, details: { itemId } });
    setMenuItems((prev) => {
      const updated = prev.filter((item) => item.id !== itemId);
      try {
        saveMenuItems(updated);
      } catch (err) {
        // Previously fell back to writing an unused key ("mezbaan_menu_items"),
        // which silently left the real menu unchanged. Log instead.
        console.error('Failed to save menu after delete', err);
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
    const before = menuItems.find((i) => i.id === itemId);
    if (before) appendAudit('menu.stock', { target: before.name, details: { itemId, from: before.stockQuantity ?? null, to: clamped } });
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
    appendAudit('menu.add', { target: name, amount: price, details: { itemId: newItem.id, categoryId, stockQuantity } });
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

  // Nothing is shown until someone signs in with their PIN.
  if (!actor) return <AuthRoot />;

  // Workers and cashiers see only their own record on the Staff screen.
  const visibleStaff = can(actor, 'staff.view.all') ? staffList : staffList.filter((s) => s.id === actor.id);

  return (
    <div className="min-h-screen bg-canvas flex flex-col font-sans">
      {/* Top Header & Bottom Navigation */}
      <Navigation
        currentScreen={currentScreen}
        onNavigate={navigate}
        currentStaff={currentStaff}
        onOpenPrinterModal={() => setIsPrinterModalOpen(true)}
        onOpenAiModal={can(actor, 'billing') ? () => setIsAiModalOpen(true) : undefined}
        canOpen={(screen) => canOpenScreen(actor, screen)}
        onSwitchUser={() => authController.openSwitch()}
      />

      {/* Screen Views */}
      <main className="flex-1 flex flex-col overflow-hidden">
        {currentScreen === 'HOME' && (
          <HomeScreen
            bills={bills}
            menuItems={menuItems}
            currentStaff={currentStaff}
            onNavigate={navigate}
            onSelectReceipt={(receipt) => setLastReceipt(receipt)}
          />
        )}

        {currentScreen === 'POS' && (
          <PosScreen
            prefill={billingPrefill}
            onPrefillUsed={() => setBillingPrefill(null)}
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
            staffList={visibleStaff}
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
          currentStaffName={currentStaff.name}
          createOrderTransaction={handleCreateOrder}
          onBillCreated={() => setBills(getBills())}
          onOpenInBilling={(draft: BillDraft) => {
            setBillingPrefill({ token: Date.now(), lines: toCartLines(draft), customerName: draft.customerName, payment: draft.payment });
            setIsAiModalOpen(false);
            navigate('POS');
          }}
        />
      )}
      <AuthRoot />
    </div>
  );
}

export default App;
