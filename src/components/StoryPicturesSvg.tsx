import React from 'react';

/**
 * Clean editorial Writing Part 7 three-panel story sequence:
 * Panel 1: Waking up late & looking at the alarm clock
 * Panel 2: Opening an empty refrigerator in surprise
 * Panel 3: Enjoying breakfast together at a sunny café
 */
export const StoryPicturesSvg: React.FC = () => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {/* Panel 1 */}
      <figure className="portal-subtle border rounded-lg p-3 flex flex-col gap-2">
        <div className="aspect-[4/3] w-full rounded border border-slate-300/80 bg-white overflow-hidden">
          <svg
            viewBox="0 0 240 180"
            className="w-full h-full"
            role="img"
            aria-label="Picture 1: Boy waking up late in bed while the alarm clock rings"
          >
            <rect width="240" height="180" fill="#f8fafc" />
            {/* Window with morning sun */}
            <rect x="20" y="18" width="64" height="58" fill="#e0f2fe" stroke="#334155" strokeWidth="2" />
            <line x1="52" y1="18" x2="52" y2="76" stroke="#334155" strokeWidth="1.5" />
            <line x1="20" y1="47" x2="84" y2="47" stroke="#334155" strokeWidth="1.5" />
            <circle cx="67" cy="33" r="9" fill="#fde047" stroke="#ca8a04" strokeWidth="1.5" />
            {/* Bed & character */}
            <rect x="24" y="112" width="132" height="44" rx="4" fill="#cbd5e1" stroke="#0f172a" strokeWidth="2" />
            <rect x="24" y="92" width="12" height="64" rx="2" fill="#475569" stroke="#0f172a" strokeWidth="2" />
            <rect x="38" y="102" width="32" height="16" rx="6" fill="#ffffff" stroke="#334155" strokeWidth="1.5" />
            {/* Person sitting up surprised */}
            <circle cx="88" cy="88" r="14" fill="#fed7aa" stroke="#0f172a" strokeWidth="2" />
            <path d="M76 82 Q88 70 100 82" fill="#1e293b" />
            <circle cx="84" cy="88" r="1.5" fill="#0f172a" />
            <circle cx="93" cy="88" r="1.5" fill="#0f172a" />
            <circle cx="89" cy="95" r="2.5" fill="none" stroke="#0f172a" strokeWidth="1.5" />
            <path d="M72 112 Q88 98 106 112" fill="#4f46e5" stroke="#0f172a" strokeWidth="2" />
            {/* Nightstand & ringing clock */}
            <rect x="172" y="112" width="46" height="44" fill="#e2e8f0" stroke="#0f172a" strokeWidth="2" />
            <circle cx="195" cy="94" r="15" fill="#ffffff" stroke="#0f172a" strokeWidth="2" />
            <line x1="195" y1="94" x2="195" y2="85" stroke="#0f172a" strokeWidth="2" strokeLinecap="round" />
            <line x1="195" y1="94" x2="203" y2="94" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" />
            <path d="M178 80 Q183 74 188 79" fill="none" stroke="#4f46e5" strokeWidth="2" />
            <path d="M202 79 Q207 74 212 80" fill="none" stroke="#4f46e5" strokeWidth="2" />
            {/* Panel number */}
            <rect x="8" y="8" width="20" height="20" rx="4" fill="#0f172a" />
            <text x="18" y="22" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">1</text>
          </svg>
        </div>
        <figcaption className="text-xs portal-muted text-center font-medium">
          1. Waking up late at 9:15
        </figcaption>
      </figure>

      {/* Panel 2 */}
      <figure className="portal-subtle border rounded-lg p-3 flex flex-col gap-2">
        <div className="aspect-[4/3] w-full rounded border border-slate-300/80 bg-white overflow-hidden">
          <svg
            viewBox="0 0 240 180"
            className="w-full h-full"
            role="img"
            aria-label="Picture 2: Looking inside an empty refrigerator in the kitchen"
          >
            <rect width="240" height="180" fill="#f8fafc" />
            {/* Kitchen floor */}
            <line x1="0" y1="154" x2="240" y2="154" stroke="#cbd5e1" strokeWidth="2" />
            {/* Open Fridge */}
            <rect x="28" y="26" width="76" height="128" rx="4" fill="#e2e8f0" stroke="#0f172a" strokeWidth="2" />
            <rect x="36" y="36" width="60" height="108" fill="#ffffff" stroke="#64748b" strokeWidth="1.5" />
            <line x1="36" y1="70" x2="96" y2="70" stroke="#94a3b8" strokeWidth="1.5" />
            <line x1="36" y1="106" x2="96" y2="106" stroke="#94a3b8" strokeWidth="1.5" />
            {/* Open Fridge Door */}
            <polygon points="104,26 134,40 134,142 104,154" fill="#cbd5e1" stroke="#0f172a" strokeWidth="2" />
            {/* Empty indicator question marks */}
            <text x="66" y="60" textAnchor="middle" fill="#94a3b8" fontSize="14" fontWeight="700">?</text>
            <text x="66" y="96" textAnchor="middle" fill="#94a3b8" fontSize="11">empty</text>
            {/* Person looking disappointed */}
            <circle cx="174" cy="66" r="15" fill="#fed7aa" stroke="#0f172a" strokeWidth="2" />
            <path d="M160 60 Q174 47 188 60" fill="#1e293b" />
            <circle cx="169" cy="65" r="1.5" fill="#0f172a" />
            <circle cx="179" cy="65" r="1.5" fill="#0f172a" />
            <path d="M169 74 Q174 70 179 74" fill="none" stroke="#0f172a" strokeWidth="1.5" />
            <rect x="158" y="84" width="32" height="44" rx="6" fill="#4f46e5" stroke="#0f172a" strokeWidth="2" />
            <line x1="166" y1="128" x2="164" y2="154" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
            <line x1="182" y1="128" x2="184" y2="154" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
            {/* Panel number */}
            <rect x="8" y="8" width="20" height="20" rx="4" fill="#0f172a" />
            <text x="18" y="22" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">2</text>
          </svg>
        </div>
        <figcaption className="text-xs portal-muted text-center font-medium">
          2. Finding an empty fridge
        </figcaption>
      </figure>

      {/* Panel 3 */}
      <figure className="portal-subtle border rounded-lg p-3 flex flex-col gap-2">
        <div className="aspect-[4/3] w-full rounded border border-slate-300/80 bg-white overflow-hidden">
          <svg
            viewBox="0 0 240 180"
            className="w-full h-full"
            role="img"
            aria-label="Picture 3: Enjoying a warm breakfast at a sunny corner cafe"
          >
            <rect width="240" height="180" fill="#f8fafc" />
            {/* Cafe Awning */}
            <path d="M16 20 H224 V44 L210 52 L196 44 L182 52 L168 44 L154 52 L140 44 L126 52 L112 44 L98 52 L84 44 L70 52 L56 44 L42 52 L28 44 L16 52 Z" fill="#4f46e5" stroke="#0f172a" strokeWidth="1.5" />
            <text x="120" y="37" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700" letterSpacing="2">CAFÉ</text>
            {/* Table & food */}
            <rect x="74" y="114" width="92" height="10" rx="2" fill="#94a3b8" stroke="#0f172a" strokeWidth="2" />
            <line x1="120" y1="124" x2="120" y2="158" stroke="#0f172a" strokeWidth="3" />
            <line x1="98" y1="158" x2="142" y2="158" stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
            {/* Coffee cup + croissant */}
            <rect x="92" y="100" width="16" height="14" rx="2" fill="#ffffff" stroke="#0f172a" strokeWidth="1.5" />
            <path d="M108 103 Q113 106 108 110" fill="none" stroke="#0f172a" strokeWidth="1.5" />
            <ellipse cx="136" cy="109" rx="14" ry="5" fill="#fbbf24" stroke="#0f172a" strokeWidth="1.5" />
            {/* Smiling person left */}
            <circle cx="56" cy="86" r="13" fill="#fed7aa" stroke="#0f172a" strokeWidth="2" />
            <path d="M44 80 Q56 70 68 80" fill="#1e293b" />
            <path d="M51 90 Q56 95 61 90" fill="none" stroke="#0f172a" strokeWidth="1.5" />
            <path d="M42 122 Q56 100 70 122 Z" fill="#4f46e5" stroke="#0f172a" strokeWidth="2" />
            {/* Smiling friend right */}
            <circle cx="184" cy="86" r="13" fill="#fed7aa" stroke="#0f172a" strokeWidth="2" />
            <path d="M172 80 Q184 68 196 80" fill="#78350f" />
            <path d="M179 90 Q184 95 189 90" fill="none" stroke="#0f172a" strokeWidth="1.5" />
            <path d="M170 122 Q184 100 198 122 Z" fill="#0ea5e9" stroke="#0f172a" strokeWidth="2" />
            {/* Panel number */}
            <rect x="8" y="8" width="20" height="20" rx="4" fill="#0f172a" />
            <text x="18" y="22" textAnchor="middle" fill="#ffffff" fontSize="12" fontWeight="700">3</text>
          </svg>
        </div>
        <figcaption className="text-xs portal-muted text-center font-medium">
          3. Enjoying breakfast at a café
        </figcaption>
      </figure>
    </div>
  );
};
