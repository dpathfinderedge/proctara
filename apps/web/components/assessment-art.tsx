// A decorative stack of assessment sheets, with no simulated scores or user data.
export function AssessmentArt() {
  return (
    <svg
      viewBox="0 0 540 410"
      fill="none"
      aria-hidden
      className="mx-auto w-full max-w-[34rem]"
    >
      <defs>
        <linearGradient id="folio" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#9185ff" />
          <stop offset="1" stopColor="#4034c5" />
        </linearGradient>
        <linearGradient id="paper" x1="0" y1="0" x2=".75" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#ebeeff" />
        </linearGradient>
        <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.15" fill="currentColor" opacity=".32" />
        </pattern>
        <filter id="lift" x="-50%" y="-50%" width="200%" height="210%">
          <feDropShadow
            dx="1"
            dy="14"
            stdDeviation="14"
            floodColor="#302881"
            floodOpacity=".19"
          />
        </filter>
      </defs>
      <g className="text-primary">
        <rect
          x="28"
          y="28"
          width="488"
          height="354"
          rx="86"
          fill="url(#dots)"
        />
        <g stroke="currentColor" opacity=".24">
          <path
            d="M10 266 389 48M80 360 514 110M30 152 435 386M161 42 530 255"
            strokeDasharray="5 6"
          />
          <ellipse cx="270" cy="218" rx="245" ry="124" />
        </g>
      </g>
      <g filter="url(#lift)">
        <path
          d="M85 245 310 125 459 211V234Q459 244 446 251L242 370Q229 378 213 371L86 298Q73 290 73 279V260Z"
          fill="#3e34ba"
        />
        <path
          d="M82 247 291 128Q306 120 321 128L449 202Q469 214 449 226L241 346Q226 354 210 346L82 272Q63 260 82 247Z"
          fill="url(#folio)"
        />
      </g>
      {[39, 20, 0].map((offset, i) => (
        <g
          key={offset}
          transform={"translate(0 " + offset + ")"}
          filter="url(#lift)"
        >
          <path
            d="M95 190V180L310 62 439 132V147Q439 153 432 157L238 269Q227 275 216 269L102 203Q95 199 95 190Z"
            fill="#c6cbfb"
          />
          <path
            d="M102 169 296 57Q307 51 318 57L432 123Q446 131 432 139L238 251Q227 257 216 251L102 185Q88 177 102 169Z"
            fill={i === 2 ? "url(#paper)" : "#f5f6ff"}
            stroke="#d6dbff"
          />
        </g>
      ))}
      <g transform="matrix(.866 .5 -.866 .5 307 75)">
        <rect width="67" height="10" rx="5" fill="#4f46db" />
        <rect y="20" width="106" height="6" rx="3" fill="#c6c9ea" />
        {[48, 89, 130, 171].map((y, i) => (
          <g key={y} transform={"translate(0 " + y + ")"}>
            <rect
              width="20"
              height="20"
              rx="5"
              stroke="#918cf9"
              strokeWidth="2"
              fill={i < 2 ? "#6056e5" : "#fff"}
            />
            {i < 2 && (
              <path
                d="m5 10 4 4 7-8"
                stroke="white"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            )}
            <rect
              x="32"
              y="2"
              width={i % 2 ? 69 : 86}
              height="6"
              rx="3"
              fill="#9da5cf"
            />
            <rect x="32" y="14" width="54" height="5" rx="2.5" fill="#c9cdec" />
          </g>
        ))}
      </g>
      <g filter="url(#lift)" transform="translate(377 128)">
        <path
          d="M0 20 53 0 106 20V62Q104 97 53 121Q2 97 0 62Z"
          fill="url(#folio)"
          stroke="#aba3ff"
          strokeWidth="3"
        />
        <path
          d="m30 58 16 16 32-34"
          stroke="white"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
