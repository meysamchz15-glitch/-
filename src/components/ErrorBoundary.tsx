import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { pushClientLog } from '../utils/logStore';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'خطای غیرمنتظره در نمایش صفحه رخ داد.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    pushClientLog({
      source: 'client',
      level: 'error',
      stage: 'رابط کاربری',
      title: 'خطای رندر در اپلیکیشن',
      detail: `${error?.message || 'خطای ناشناخته'}${info.componentStack ? `\n${info.componentStack.slice(0, 400)}` : ''}`,
      cause: 'استثنای مدیریت‌نشده در یکی از کامپوننت‌های صفحه.',
      suggestion: 'روی دکمه بارگذاری مجدد بزنید و اگر مشکل تکرار شد از صفحه لاگ زنده گزارش را بررسی کنید.',
    });
  }

  handleReload = (): void => {
    window.location.reload();
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen bg-[#0B0D12] text-slate-100 flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full rounded-2xl border border-rose-500/40 bg-[#131720] p-6 text-center space-y-4 shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
              <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-extrabold text-slate-100">
                خطایی در نمایش استودیو رخ داد
              </h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                {this.state.errorMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-[#F5A623] px-4 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition-colors"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>بارگذاری مجدد استودیو</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
