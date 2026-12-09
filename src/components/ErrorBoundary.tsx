import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('NaviVision UI error boundary caught:', error, info.componentStack);
  }

  private handleResetAndReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore storage cleanup failure
    }
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="min-h-[100dvh] bg-[#101820] text-[#F4F5F6] flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#18232D] p-6 space-y-4 text-center shadow-2xl">
          <div className="w-12 h-12 mx-auto rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold">Something went wrong loading this view</h2>
          <p className="text-xs text-[#AAB6BF] leading-relaxed break-words">
            {this.state.error.message || 'An unexpected interface error occurred.'}
          </p>
          <button
            type="button"
            onClick={() => void this.handleResetAndReload()}
            className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm inline-flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" /> Refresh &amp; Clear Cached Assets
          </button>
        </div>
      </div>
    );
  }
}
