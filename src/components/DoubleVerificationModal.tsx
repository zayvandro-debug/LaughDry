import React, { useState, useEffect } from 'react';
import { Lock, Eye, EyeOff, ShieldAlert, KeyRound, X } from 'lucide-react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  checkRateLimit,
  formatLockoutMessage,
  recordFailedAttempt,
  resetRateLimit,
} from '../utils/authRateLimiter';

interface DoubleVerificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
  title: string;
  description: string;
  actionButtonText?: string;
  actionButtonVariant?: 'danger' | 'warning' | 'primary';
  defaultEmail?: string;
}

export const DoubleVerificationModal: React.FC<DoubleVerificationModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  title,
  description,
  actionButtonText = 'Verifikasi & Lanjutkan',
  actionButtonVariant = 'danger',
  defaultEmail,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  const currentUser = auth.currentUser;
  const hasPasswordProvider = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'password')
  );
  const hasGoogleProvider = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'google.com')
  );
  const isDevOfflineSession =
    import.meta.env.DEV &&
    !currentUser &&
    typeof localStorage !== 'undefined' &&
    localStorage.getItem('laughdry_firebase_disabled') === 'true';

  useEffect(() => {
    if (isOpen) {
      const activeEmail = currentUser?.email || defaultEmail || '';
      setEmail(activeEmail);
      setPassword('');
      setErrorMessage('');
      setIsVerifying(false);
      setShowPassword(false);
    }
  }, [isOpen, defaultEmail, currentUser?.email]);

  if (!isOpen) return null;

  const rateScope = `double_verify:${currentUser?.uid || 'anon'}`;

  const handleGoogleReauth = async () => {
    const rl = checkRateLimit(rateScope);
    if (!rl.allowed) {
      setErrorMessage(formatLockoutMessage(rl.remainingSeconds));
      return;
    }
    if (!currentUser) {
      setErrorMessage('Sesi Firebase Auth tidak ditemukan. Silakan login ulang.');
      return;
    }
    setIsVerifying(true);
    setErrorMessage('');
    try {
      const provider = new GoogleAuthProvider();
      await reauthenticateWithPopup(currentUser, provider);
      resetRateLimit(rateScope);
      setIsVerifying(false);
      onClose();
      await onSuccess();
    } catch (err: any) {
      const status = recordFailedAttempt(rateScope);
      setIsVerifying(false);
      if (!status.allowed) {
        setErrorMessage(formatLockoutMessage(status.remainingSeconds));
      } else {
        setErrorMessage(
          `Verifikasi ulang Google gagal (${err?.code || err?.message || 'Dibatalkan'}).`
        );
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const rl = checkRateLimit(rateScope);
    if (!rl.allowed) {
      setErrorMessage(formatLockoutMessage(rl.remainingSeconds));
      return;
    }

    if (isDevOfflineSession) {
      if (password.trim().length < 4) {
        setErrorMessage('Mode DEV offline: masukkan konfirmasi minimal 4 karakter.');
        return;
      }
      setIsVerifying(false);
      onClose();
      await onSuccess();
      return;
    }

    const cleanEmail = (currentUser?.email || email).trim().toLowerCase();
    const cleanPass = password;

    if (!currentUser) {
      setErrorMessage('Sesi Firebase Auth tidak aktif. Silakan masuk ulang terlebih dahulu.');
      return;
    }
    if (!cleanEmail) {
      setErrorMessage('Alamat email akun Owner tidak ditemukan.');
      return;
    }
    if (email.trim().toLowerCase() !== cleanEmail) {
      const status = recordFailedAttempt(rateScope);
      setErrorMessage(
        status.allowed
          ? 'Email harus sama dengan akun Owner yang sedang login.'
          : formatLockoutMessage(status.remainingSeconds)
      );
      return;
    }
    if (!cleanPass) {
      setErrorMessage('Silakan masukkan kata sandi akun Firebase Anda.');
      return;
    }

    setIsVerifying(true);
    setErrorMessage('');

    try {
      const credential = EmailAuthProvider.credential(cleanEmail, cleanPass);
      await reauthenticateWithCredential(currentUser, credential);
      resetRateLimit(rateScope);
      setIsVerifying(false);
      onClose();
      await onSuccess();
    } catch (err: any) {
      const status = recordFailedAttempt(rateScope);
      setIsVerifying(false);
      if (!status.allowed) {
        setErrorMessage(formatLockoutMessage(status.remainingSeconds));
        return;
      }
      const code = err?.code || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setErrorMessage('Kata sandi akun Owner tidak sesuai. Verifikasi ganda ditolak.');
      } else if (code === 'auth/too-many-requests') {
        setErrorMessage('Terlalu banyak percobaan di server autentikasi. Tunggu beberapa saat.');
      } else if (hasGoogleProvider && !hasPasswordProvider) {
        setErrorMessage('Akun Anda login via Google. Gunakan tombol Verifikasi Ulang via Google di bawah.');
      } else {
        setErrorMessage(`Verifikasi ganda gagal: ${err?.message || 'Akses ditolak'}`);
      }
    }
  };

  const getButtonBg = () => {
    switch (actionButtonVariant) {
      case 'warning':
        return 'bg-amber-600 hover:bg-amber-700 text-white';
      case 'primary':
        return 'bg-sky-600 hover:bg-sky-700 text-white';
      case 'danger':
      default:
        return 'bg-rose-600 hover:bg-rose-700 text-white';
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
      <div
        className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-200 shadow-2xl space-y-4 text-left animate-scaleIn relative"
        id="modal-double-verification"
      >
        <button
          type="button"
          onClick={onClose}
          disabled={isVerifying}
          className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full transition cursor-pointer"
          title="Tutup"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-start gap-3 border-b border-slate-150 pb-3">
          <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center text-xl shrink-0 shadow-3xs">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-[9.5px] font-black uppercase text-rose-600 tracking-wider bg-rose-50 px-2 py-0.5 rounded-md border border-rose-150 flex items-center gap-1">
                <Lock className="w-2.5 h-2.5" /> Re-autentikasi Owner
              </span>
            </div>
            <h4 className="font-black text-slate-900 text-sm mt-1">{title}</h4>
          </div>
        </div>

        <p className="text-slate-600 text-xs leading-relaxed">
          {description}
        </p>

        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2 text-[11px] text-amber-900 font-medium">
          <KeyRound className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            Untuk aksi destruktif ini, sistem memverifikasi ulang sesi Firebase Auth Owner Anda secara langsung (tanpa password lokal).
          </span>
        </div>

        {errorMessage && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-bold animate-shake">
            {errorMessage}
          </div>
        )}

        {hasGoogleProvider && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleGoogleReauth}
              disabled={isVerifying}
              className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-extrabold text-xs rounded-xl transition flex items-center justify-center gap-2 cursor-pointer shadow-xs disabled:opacity-50"
            >
              <img
                src="https://www.gstatic.com/images/branding/product/1x/gsa_64dp.png"
                alt="Google"
                className="w-4 h-4 object-contain"
              />
              <span>Verifikasi Ulang dengan Akun Google ({currentUser?.email})</span>
            </button>
            {hasPasswordProvider && (
              <div className="text-center text-[10px] text-slate-400 font-bold uppercase">
                Atau masukkan kata sandi akun
              </div>
            )}
          </div>
        )}

        {(hasPasswordProvider || !hasGoogleProvider) && (
          <form onSubmit={handleSubmit} className="space-y-3.5 pt-1">
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                Email Akun Owner Aktif:
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                readOnly={Boolean(currentUser?.email)}
                placeholder="email owner terdaftar"
                required
                disabled={isVerifying}
                className="w-full bg-slate-100 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 outline-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                Kata Sandi Akun Firebase:
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi akun Firebase Anda"
                  required
                  disabled={isVerifying}
                  autoFocus
                  className="w-full bg-slate-50 border border-slate-300 focus:border-rose-600 focus:bg-white rounded-xl px-3 py-2 pr-10 text-xs font-semibold text-slate-900 outline-none transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-650 transition cursor-pointer"
                  title={showPassword ? 'Sembunyikan' : 'Tampilkan'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={onClose}
                disabled={isVerifying}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifying}
                className={`flex-1 py-2.5 ${getButtonBg()} font-black rounded-xl transition cursor-pointer shadow-md text-center active:scale-95 disabled:opacity-50 flex items-center justify-center gap-1.5`}
              >
                {isVerifying ? (
                  <>
                    <span className="animate-spin">⏳</span>
                    <span>Memverifikasi...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>{actionButtonText}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {hasGoogleProvider && !hasPasswordProvider && (
          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isVerifying}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
            >
              Batal
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
