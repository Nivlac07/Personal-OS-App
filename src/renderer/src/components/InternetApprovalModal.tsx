import React from 'react'
import { Globe, ShieldAlert, Check, Clock, ShieldCheck, X } from 'lucide-react'
import type { InternetApprovalRequest } from '@shared/types'

interface Props {
  approvals: InternetApprovalRequest[]
  onDecide: (id: string, action: 'once' | 'session' | 'always' | 'block') => void
}

export const InternetApprovalModal: React.FC<Props> = ({ approvals, onDecide }) => {
  if (approvals.length === 0) return null
  const current = approvals[0]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl border border-amber-500/40 bg-[#1d242e] shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 bg-amber-500/10 border-b border-amber-500/20">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-white">
              KI möchte auf das Internet zugreifen
            </h3>
            <p className="text-xs text-slate-400">
              Internetsperre ist aktiv – deine Erlaubnis wird benötigt
              {approvals.length > 1 ? ` (+${approvals.length - 1} weitere)` : ''}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-[#161b22] border border-[#2d3746] p-3.5">
            <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
              <Globe className="h-3.5 w-3.5 text-sky-400" />
              <span>Ziel-Domain</span>
              <span className="ml-auto font-mono text-[11px] text-slate-500">
                {current.method} :{current.port}
              </span>
            </div>
            <div className="font-mono text-sm font-semibold text-sky-300 break-all">
              {current.host}
            </div>
            {current.url && current.url !== `https://${current.host}:${current.port}` && (
              <div className="mt-1 font-mono text-xs text-slate-400 break-all line-clamp-2">
                {current.url}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              onClick={() => onDecide(current.id, 'once')}
              className="flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-3.5 py-2.5 text-xs font-medium transition-colors"
            >
              <Check className="h-4 w-4" />
              Einmalig erlauben
            </button>
            <button
              onClick={() => onDecide(current.id, 'session')}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 text-white px-3.5 py-2.5 text-xs font-medium transition-colors"
            >
              <Clock className="h-4 w-4" />
              Für Sitzung erlauben
            </button>
            <button
              onClick={() => onDecide(current.id, 'always')}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] text-slate-200 px-3.5 py-2.5 text-xs font-medium transition-colors"
            >
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Immer erlauben (Whitelist)
            </button>
            <button
              onClick={() => onDecide(current.id, 'block')}
              className="flex items-center justify-center gap-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 px-3.5 py-2.5 text-xs font-medium transition-colors"
            >
              <X className="h-4 w-4" />
              Blockieren
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
