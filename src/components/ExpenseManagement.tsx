import React, { useState } from 'react';
import { Expense, User, ExpenseCategory } from '../types';
import { LaughDryDatabase } from '../data/mockDatabase';
import { hasPermission } from '../utils/rbac';
import { toIntRupiah } from '../domain/pricing';

const safeToIsoDate = (dateInput?: string): string => {
  if (!dateInput) return new Date().toISOString();
  const parsed = new Date(dateInput);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
};

const safeFormatDateId = (dateInput?: string): string => {
  if (!dateInput) return '-';
  const parsed = new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
};

const parseIndonesianRupiah = (raw: string): number => {
  const cleaned = String(raw || '').trim().replace(/[^\d.,]/g, '');
  if (!cleaned) return 0;
  // Treat dots/commas as thousand separators unless there's a trailing 1-2 digit decimal
  const normalized = cleaned.replace(/[.,](\d{1,2})$/, '.$1').replace(/[.,](?=\d{3}\b)/g, '');
  const num = Number(normalized);
  return Number.isFinite(num) ? Math.round(num) : 0;
};

interface ExpenseManagementProps {
  expenses: Expense[];
  setExpenses: React.Dispatch<React.SetStateAction<Expense[]>>;
  currentUser: User;
  onShowToast: (msg: string) => void;
  loadDB: () => void;
  canManageExpenses?: boolean;
}

export const ExpenseManagement: React.FC<ExpenseManagementProps> = ({
  expenses,
  setExpenses,
  currentUser,
  onShowToast,
  loadDB,
  canManageExpenses,
}) => {
  const isAuthorized =
    canManageExpenses !== undefined
      ? canManageExpenses
      : hasPermission(currentUser, 'manage_expenses', currentUser?.role === 'owner' ? 'owner' : 'karyawan');
  const [expenseForm, setExpenseForm] = useState({
    description: '',
    category: 'Lainnya' as ExpenseCategory,
    amount: '',
    date: new Date().toISOString().split('T')[0],
    paymentMethod: 'Cash',
  });
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [deleteConfirmExpense, setDeleteConfirmExpense] = useState<Expense | null>(null);

  const handleExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorized) {
      onShowToast('⛔ Akses ditolak: izin Tulis Pengeluaran tidak aktif.');
      return;
    }
    if (!expenseForm.description.trim() || !expenseForm.amount) {
      onShowToast("Lengkapi deskripsi dan jumlah nominal pengeluaran!");
      return;
    }

    const amountVal = parseIndonesianRupiah(expenseForm.amount);
    if (!Number.isFinite(amountVal) || amountVal <= 0) {
      onShowToast("Masukkan nominal rupiah pengeluaran yang valid!");
      return;
    }

    const trimmedDesc = expenseForm.description.trim();
    const latestExpenses = LaughDryDatabase.getExpenses();

    if (editingExpense) {
      const updatedExpenses = latestExpenses.map(e => {
        if (e.id === editingExpense.id) {
          return {
            ...e,
            description: trimmedDesc,
            category: expenseForm.category,
            amount: amountVal,
            date: expenseForm.date ? safeToIsoDate(expenseForm.date) : e.date,
            paymentMethod: expenseForm.paymentMethod,
          };
        }
        return e;
      });

      LaughDryDatabase.saveExpenses(updatedExpenses);
      setExpenses(LaughDryDatabase.getExpenses());

      LaughDryDatabase.logActivity(
        currentUser.id,
        currentUser.name,
        currentUser.role,
        'EXPENSE_UPDATE',
        `Mengubah pengeluaran [${editingExpense.category}] "${editingExpense.description}" menjadi "${trimmedDesc}" Rp ${amountVal.toLocaleString('id-ID')} (${expenseForm.paymentMethod})`
      );

      setEditingExpense(null);
      setExpenseForm({
        description: '',
        category: 'Lainnya',
        amount: '',
        date: new Date().toISOString().split('T')[0],
        paymentMethod: 'Cash',
      });
      onShowToast("Pengeluaran rutin berhasil diperbarui!");
      loadDB();
      return;
    }

    const newExpense: Expense = {
      id: `exp-${Date.now()}`,
      description: trimmedDesc,
      category: expenseForm.category,
      amount: amountVal,
      branchId: currentUser.branchId,
      date: safeToIsoDate(expenseForm.date),
      recordedBy: currentUser.name,
      paymentMethod: expenseForm.paymentMethod,
    };

    const updatedExpenses = [newExpense, ...latestExpenses];
    LaughDryDatabase.saveExpenses(updatedExpenses);
    setExpenses(LaughDryDatabase.getExpenses());

    LaughDryDatabase.logActivity(
        currentUser.id,
        currentUser.name,
        currentUser.role,
        'EXPENSE_CREATE',
        `Mencatat pengeluaran [${expenseForm.category}] ${trimmedDesc} sebesar Rp ${amountVal.toLocaleString('id-ID')} [${expenseForm.paymentMethod}]`
    );

    setExpenseForm({
      description: '',
      category: 'Lainnya',
      amount: '',
      date: new Date().toISOString().split('T')[0],
      paymentMethod: 'Cash',
    });

    onShowToast("Pengeluaran rutin berhasil dicatat!");
    loadDB();
  };

  const startEditExpense = (exp: Expense) => {
    if (!isAuthorized) {
      onShowToast('⛔ Akses ditolak: izin Tulis Pengeluaran tidak aktif.');
      return;
    }
    setEditingExpense(exp);
    setExpenseForm({
      description: exp.description,
      category: exp.category,
      amount: exp.amount.toString(),
      date: exp.date ? exp.date.split('T')[0] : new Date().toISOString().split('T')[0],
      paymentMethod: exp.paymentMethod || 'Cash',
    });
  };

  const cancelEditExpense = () => {
    setEditingExpense(null);
    setExpenseForm({
      description: '',
      category: 'Lainnya',
      amount: '',
      date: new Date().toISOString().split('T')[0],
      paymentMethod: 'Cash',
    });
  };

  const executeDeleteExpense = (expenseId: string) => {
    if (!isAuthorized) {
      onShowToast('⛔ Akses ditolak: izin Tulis Pengeluaran tidak aktif.');
      return;
    }
    const latestExpenses = LaughDryDatabase.getExpenses();
    const exp = latestExpenses.find(e => e.id === expenseId) || expenses.find(e => e.id === expenseId);
    if (!exp) return;
    LaughDryDatabase.deleteExpenseById(expenseId);
    setExpenses(LaughDryDatabase.getExpenses());
    LaughDryDatabase.logActivity(
      currentUser.id,
      currentUser.name,
      currentUser.role,
      'EXPENSE_DELETE',
      `Menghapus pencatatan pengeluaran [${exp.category}] ${exp.description}`
    );
    onShowToast("Pencatatan pengeluaran berhasil dihapus!");
    setDeleteConfirmExpense(null);
    loadDB();
  };

  const branchExps = expenses.filter(e => e.branchId === currentUser.branchId);
  const oneWeekAgo = new Date();
  oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
  oneWeekAgo.setHours(0, 0, 0, 0);

  const filteredBranchExps = branchExps.filter(e => {
    const expDate = new Date(e.date);
    return !Number.isNaN(expDate.getTime()) && expDate >= oneWeekAgo;
  });

  const [currentPage, setCurrentPage] = useState(1);
  const [sortBy, setSortBy] = useState<'date' | 'amount' | 'category'>('date');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');

  const handleSortChange = (field: 'date' | 'amount' | 'category') => {
    if (sortBy === field) {
      setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'category' ? 'asc' : 'desc');
    }
    setCurrentPage(1);
  };

  const sortedBranchExps = [...filteredBranchExps].sort((a, b) => {
    const dir = sortDir === 'asc' ? 1 : -1;
    if (sortBy === 'amount') {
      return (toIntRupiah(a.amount) - toIntRupiah(b.amount)) * dir;
    }
    if (sortBy === 'category') {
      const catCmp = (a.category || '').localeCompare(b.category || '', 'id-ID');
      if (catCmp !== 0) return catCmp * dir;
      const tb = new Date(b.date).getTime();
      const ta = new Date(a.date).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    }
    const ta = new Date(a.date).getTime();
    const tb = new Date(b.date).getTime();
    const timeDiff = (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
    return timeDiff * dir;
  });

  const itemsPerPage = 20;
  const totalPages = Math.ceil(sortedBranchExps.length / itemsPerPage) || 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginatedExpenses = sortedBranchExps.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);
  const weeklyExpenseTotal = sortedBranchExps.reduce((sum, e) => sum + toIntRupiah(e.amount), 0);

  if (!isAuthorized) {
    return (
      <div className="p-8 text-center bg-rose-50/60 border border-rose-200 rounded-2xl space-y-2">
        <div className="text-2xl">🔒</div>
        <h3 className="text-xs font-black text-rose-800 uppercase tracking-wider">Akses Pengeluaran Dibatasi</h3>
        <p className="text-xs text-rose-700">
          Akun kasir Anda belum memiliki izin <strong>Tulis Pengeluaran</strong>. Hubungi Owner untuk mengaktifkannya.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-fadeIn" id="menu-content-expense">
      {/* Form Side */}
      <div className="lg:col-span-5">
        <form onSubmit={handleExpenseSubmit} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <div>
            <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 bg-rose-500 rounded-full animate-pulse"></span>
              {editingExpense ? '✏️ Edit Catatan Pengeluaran' : 'Catat Pengeluaran Baru'}
            </h3>
            <p className="text-[10.5px] text-slate-400 mt-1 leading-normal font-sans hidden md:block">
              {editingExpense
                ? `Sedang mengedit pengeluaran: "${editingExpense.description}". Anda dapat mengubah nilai deskripsi, kategori, maupun nominal rupiahnya.`
                : 'Masukkan biaya operasional rutin gerai cabang (misal pembelian deterjen, gas harian, listrik bulanan, air, dll) secara akurat.'}
            </p>
          </div>

          <div className="space-y-3 text-xs font-sans">
            <div className="space-y-1">
              <label className="text-slate-600 font-bold block">Deskripsi / Detail Pengeluaran:</label>
              <input
                type="text"
                required
                value={expenseForm.description}
                onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                placeholder="Contoh: Pembelian Deterjen Konsentrat 5 Liter"
                className="w-full bg-slate-50 border border-slate-205 p-2.5 rounded-xl text-slate-900 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-slate-605 font-bold block">Kategori Pengeluaran:</label>
              <select
                value={expenseForm.category}
                onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value as ExpenseCategory })}
                className="w-full bg-slate-50 border border-slate-205 p-2.5 rounded-xl font-bold text-slate-700 focus:bg-white focus:outline-none"
              >
                {['Detergen/Softener', 'Listrik', 'Air', 'Maintenance', 'Perlengkapan', 'Gaji', 'Sewa', 'Transportasi', 'Gas', 'Lainnya'].map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-slate-605 font-bold block">Metode Pengeluaran / Kas:</label>
              <select
                value={expenseForm.paymentMethod}
                onChange={(e) => setExpenseForm({ ...expenseForm, paymentMethod: e.target.value })}
                className="w-full bg-slate-50 border border-slate-205 p-2.5 rounded-xl font-bold text-slate-700 focus:bg-white focus:outline-none"
              >
                <option value="Cash">💵 Cash / Tunai</option>
                <option value="QRIS">📱 QRIS / Non-Tunai</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-slate-605 font-bold block">Tanggal Pengeluaran:</label>
              <input
                type="date"
                required
                value={expenseForm.date}
                onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })}
                className="w-full bg-slate-50 border border-slate-205 p-2.5 rounded-xl font-bold text-slate-700 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-slate-605 font-bold block">Jumlah Uang / Nominal (Rp):</label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-extrabold text-slate-400">Rp</span>
                <input
                  type="text"
                  required
                  value={expenseForm.amount}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^0-9.,]/g, '');
                    setExpenseForm({ ...expenseForm, amount: val });
                  }}
                  placeholder="Contoh: 125.000 atau 125000"
                  className="w-full bg-slate-50 border border-slate-205 pl-9 pr-4 py-2.5 rounded-xl font-black text-slate-900 text-sm focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex gap-2.5">
            {editingExpense && (
              <button
                type="button"
                onClick={cancelEditExpense}
                className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-705 font-extrabold rounded-xl text-xs uppercase tracking-wider transition cursor-pointer text-center"
              >
                Batal
              </button>
            )}
            <button
              type="submit"
              className="flex-3 py-3 bg-rose-500 hover:bg-rose-600 text-slate-950 font-black rounded-xl text-xs uppercase tracking-wider transition shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              {editingExpense ? '✏️ Perbarui Pengeluaran' : '💸 Simpan Pengeluaran Harian'}
            </button>
          </div>
        </form>
      </div>

      {/* History / Summary List Side */}
      <div className="lg:col-span-7 space-y-3">
        <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                Riwayat Pengeluaran Cabang ({sortedBranchExps.length})
              </h3>
              <p className="text-[10px] text-slate-400 hidden md:block">7 hari terakhir</p>
            </div>
            <div className="text-right shrink-0">
              <span className="text-[9.5px] font-bold text-slate-400 block leading-none">Total 7 Hari</span>
              <span className="text-xs font-black text-rose-600 font-mono">Rp {weeklyExpenseTotal.toLocaleString('id-ID')}</span>
            </div>
          </div>

          {/* Sort By Controls */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Urutkan (Sort by):</span>
            <div className="flex items-center gap-1 flex-wrap">
              {[
                { key: 'date' as const, label: 'Tanggal' },
                { key: 'amount' as const, label: 'Jumlah' },
                { key: 'category' as const, label: 'Kategori' }
              ].map((opt) => {
                const isActive = sortBy === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => handleSortChange(opt.key)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer border ${
                      isActive
                        ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {isActive && (
                      <span className="text-[9px] text-sky-300 font-black">
                        {sortDir === 'desc' ? '↓' : '↑'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-h-[460px] lg:max-h-[540px] overflow-y-auto divide-y divide-slate-100 pr-1">
            {filteredBranchExps.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 font-medium whitespace-normal bg-slate-50 rounded-xl border border-dashed border-slate-200">
                Belum ada pengeluaran rutin tercatat dalam 1 minggu terakhir.
              </div>
            ) : (
              paginatedExpenses.map(exp => (
                <div
                  key={exp.id}
                  className={`py-1.5 px-2 transition-colors flex items-center justify-between gap-2 ${
                    editingExpense?.id === exp.id ? 'bg-amber-50/70 rounded-lg' : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-slate-800 text-[11px] truncate">{exp.description}</span>
                      <span className="bg-slate-100 text-slate-600 text-[9px] font-semibold px-1.5 py-0.5 rounded shrink-0">
                        {exp.category}
                      </span>
                    </div>
                    <div className="text-[9.5px] text-slate-400 font-medium flex items-center gap-1.5 truncate mt-0.5">
                      <span>{safeFormatDateId(exp.date)}</span>
                      <span>&bull;</span>
                      <span className={exp.paymentMethod === 'QRIS' ? 'text-purple-600 font-semibold' : 'text-emerald-600 font-semibold'}>
                        {exp.paymentMethod === 'QRIS' ? 'QRIS' : 'Cash'}
                      </span>
                      <span>&bull;</span>
                      <span className="truncate">{exp.recordedBy}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 font-sans">
                    <span className="font-extrabold text-rose-600 text-[11.5px] font-mono whitespace-nowrap">
                      Rp {toIntRupiah(exp.amount).toLocaleString('id-ID')}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => startEditExpense(exp)}
                        className="w-6 h-6 flex items-center justify-center hover:bg-sky-50 text-sky-600 rounded-md transition text-[10.5px] cursor-pointer"
                        title="Edit Pengeluaran"
                      >
                        ✏️
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmExpense(exp)}
                        className="w-6 h-6 flex items-center justify-center hover:bg-rose-50 text-rose-500 rounded-md transition text-[11px] font-bold cursor-pointer"
                        title="Hapus Pengeluaran"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
              <span className="text-[10px] font-bold text-slate-400">
                Hal {safePage} / {totalPages} ({filteredBranchExps.length} catatan)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                  disabled={safePage <= 1}
                  className={`px-2 py-0.5 rounded-lg text-xs font-bold transition ${
                    safePage <= 1
                      ? 'bg-slate-100 text-slate-300 cursor-not-allowed'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer active:scale-95'
                  }`}
                >
                  ◀
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                  disabled={safePage >= totalPages}
                  className={`px-2 py-0.5 rounded-lg text-xs font-bold transition ${
                    safePage >= totalPages
                      ? 'bg-slate-100 text-slate-300 cursor-not-allowed'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer active:scale-95'
                  }`}
                >
                  ▶
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* POPUP KONFIRMASI HAPUS PENGELUARAN */}
      {/* ========================================================= */}
      {deleteConfirmExpense && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4 text-center select-none animate-fadeIn">
            <div className="space-y-2">
              <span className="text-3xl block">🗑️</span>
              <h4 className="font-extrabold text-slate-900 text-xs uppercase tracking-wider">Hapus Catatan Pengeluaran</h4>
              <p className="text-slate-500 font-semibold text-[11.5px] leading-relaxed">
                Apakah Anda yakin ingin menghapus catatan pengeluaran <strong>"{deleteConfirmExpense.description}"</strong> sebesar <strong>Rp {deleteConfirmExpense.amount.toLocaleString()}</strong>?
              </p>
            </div>
            <div className="flex gap-2 text-xs pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmExpense(null)}
                className="flex-1 py-1.5 bg-slate-200 hover:bg-slate-250 text-slate-700 font-bold rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => executeDeleteExpense(deleteConfirmExpense.id)}
                className="flex-1 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-xl transition shadow-md cursor-pointer"
              >
                Ya, Hapus Catatan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
