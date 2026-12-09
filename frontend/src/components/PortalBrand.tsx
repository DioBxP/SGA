import { GraduationCap } from 'lucide-react';

export default function PortalBrand() {
  return (
    <div className="flex items-center gap-3">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/15 bg-gradient-to-br from-uleam-500/60 to-uleam-700/40 text-white shadow-inner">
        <GraduationCap className="h-6 w-6" aria-hidden="true" />
      </span>
      <span>
        <span className="block text-lg font-semibold leading-tight tracking-tight text-white">SGA 2.0</span>
        <span className="block text-xs text-uleam-200">Portal académico</span>
      </span>
    </div>
  );
}
