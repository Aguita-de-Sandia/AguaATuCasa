export function Logo({
  size = 32,
  decorative = false,
  className,
}: {
  size?: number
  /** Mantiene compatibilidad con llamadas antiguas (el icono ya funciona sobre fondo oscuro). */
  onDark?: boolean
  /** true cuando el nombre ya aparece escrito junto al logo. */
  decorative?: boolean
  className?: string
}) {
  const height = Math.max(24, size)
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 200 240"
      width={(height * 200) / 240}
      height={height}
      fill="none"
      className={className}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': 'Agua en tu Casa' })}
    >
      <path d="M100 18 C100 18 178 106 178 158 C178 201 143 228 100 228 C57 228 22 201 22 158 C22 106 100 18 100 18 Z" stroke="#0066FF" strokeWidth="11" strokeLinejoin="round" fill="#FFFFFF" /><path d="M54 128 L100 90 L146 128 H134 V142 H122 V120 L100 102 L78 120 V138 H66 V128 Z" fill="#0F294A" /><rect x="118" y="96" width="11" height="18" fill="#0F294A" /><path d="M44 185 C65 174 85 182 105 188 C125 194 143 188 156 180 C145 198 125 206 102 203 C78 200 58 190 44 185 Z" fill="#00C4B4" /><g fill="#0F294A"><path d="M56 142 H104 C114 142 120 149 120 158 C120 167 114 174 104 174 H56 C46 174 40 167 40 158 C40 149 46 142 56 142 Z" /><rect x="70" y="137" width="18" height="5" rx="2" /><path d="M45 155 C55 150 68 152 80 156 C92 160 104 159 115 154 C114 147 109 145 103 145 H57 C50 145 46 149 45 155 Z" fill="#FFFFFF" /><path d="M124 144 H140 L152 161 V174 H124 V144 Z" /><path d="M129 149 H138 L146 160 H129 V149 Z" fill="#FFFFFF" /><rect x="38" y="172" width="118" height="6" rx="2" /><circle cx="66" cy="179" r="11" fill="#FFFFFF" /><circle cx="66" cy="179" r="8.5" fill="#0F294A" /><circle cx="66" cy="179" r="3.5" fill="#FFFFFF" /><circle cx="132" cy="179" r="11" fill="#FFFFFF" /><circle cx="132" cy="179" r="8.5" fill="#0F294A" /><circle cx="132" cy="179" r="3.5" fill="#FFFFFF" /></g>
    </svg>
  )
}
