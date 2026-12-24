import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, Mail } from 'lucide-react';
import { useAuth } from '../../auth/AuthProvider';
import { LegalLinks } from '../../components/common/LegalLinks';

/** Shared frame for the sign-in pages, matching the app's brand lockup and cards. */
export const AuthLayout: React.FC<{
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({ title, subtitle, children, footer }) => {
  const { mode } = useAuth();
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="flex items-center gap-2.5 mb-6 justify-center">
          <div className="h-9 w-9 rounded-md bg-slate-900 text-white flex items-center justify-center font-bold text-sm tracking-tight">
            CI
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-slate-900">CHANNELIAM</div>
            <div className="text-[11px] font-medium text-slate-500">Audience Intelligence</div>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg shadow-sm p-6">
          <h1 className="text-base font-semibold text-slate-900">{title}</h1>
          {subtitle && <p className="text-xs text-slate-500 mt-1 leading-relaxed">{subtitle}</p>}
          <div className="mt-5">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-xs text-slate-500">{footer}</div>}
        <div className="mt-6 text-center"><LegalLinks prefix="By signing in you accept the" /></div>
        {mode === 'mock' && <MockInbox />}
      </div>
    </div>
  );
};

export const Field: React.FC<
  React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }
> = ({ label, hint, id, ...props }) => {
  const inputId = id ?? `f-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <label htmlFor={inputId} className="block">
      <span className="text-xs font-medium text-slate-700">{label}</span>
      <input
        id={inputId}
        {...props}
        className="mt-1 w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors"
      />
      {hint && <span className="block text-[11px] text-slate-500 mt-1">{hint}</span>}
    </label>
  );
};

export const PrimaryButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }
> = ({ busy, children, disabled, className = '', ...props }) => (
  <button
    {...props}
    disabled={disabled || busy}
    className={`w-full h-9 inline-flex items-center justify-center gap-2 px-3.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors ${className}`}
  >
    {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
    {children}
  </button>
);

export const SecondaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
  children,
  className = '',
  ...props
}) => (
  <button
    {...props}
    className={`w-full h-9 inline-flex items-center justify-center gap-2 px-3.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors ${className}`}
  >
    {children}
  </button>
);

export const Notice: React.FC<{ tone: 'error' | 'info' | 'success'; children: React.ReactNode }> = ({
  tone,
  children,
}) => {
  const styles = {
    error: 'border-amber-200 bg-amber-50 text-amber-900',
    info: 'border-slate-200 bg-slate-50 text-slate-700',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  }[tone];
  const Icon = tone === 'error' ? AlertTriangle : tone === 'success' ? CheckCircle2 : Info;
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-2 rounded-md border px-3 py-2.5 text-xs leading-relaxed ${styles}`}>
      <Icon className="h-4 w-4 shrink-0 mt-px" />
      <div>{children}</div>
    </div>
  );
};

export const FullPageLoader: React.FC<{ label: string }> = ({ label }) => (
  <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center" role="status">
    <div className="flex items-center gap-2 text-xs text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" />
      {label}…
    </div>
  </div>
);

/** DEVELOPMENT ONLY (VITE_AUTH_MODE=mock): shows the emails the mock backend "sent". */
const MockInbox: React.FC = () => {
  const { backend } = useAuth();
  const [mails, setMails] = useState<{ id: string; to: string; subject: string; link: string; used: boolean }[]>([]);
  useEffect(() => {
    const b = backend as unknown as { readOutbox?: () => typeof mails } | null;
    if (!b?.readOutbox) return;
    const tick = () => setMails(b.readOutbox!());
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [backend]);
  return (
    <div className="mt-6 border border-dashed border-slate-300 rounded-lg p-3 bg-white/60" data-testid="mock-inbox">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
        <Mail className="h-3.5 w-3.5" /> Mock inbox (development only, no real email is sent)
      </div>
      {mails.length === 0 ? (
        <p className="text-[11px] text-slate-500 mt-1">No messages.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {mails.slice(0, 6).map((m) => (
            <li key={m.id} className="text-[11px] text-slate-600">
              <span className="font-mono">{m.to}</span> · {m.subject}{' '}
              {m.used ? (
                <span className="text-slate-400">(used)</span>
              ) : (
                <a className="text-blue-600 hover:underline" href={m.link}>
                  open link
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
