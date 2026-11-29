export function FoodArt({
  kind = "rice",
  className = "",
}: {
  kind?: string;
  className?: string;
}) {
  const tea = kind === "tea" || kind === "lime";
  const salad = kind === "salad";
  const noodle = kind === "noodle";
  const bg = tea
    ? "#e4edcf"
    : salad
      ? "#dfebd5"
      : kind === "beef"
        ? "#efe0d3"
        : "#eee7d9";
  return (
    <svg
      className={className}
      viewBox="0 0 400 280"
      role="img"
      aria-label="餐品插画"
    >
      <rect width="400" height="280" fill={bg} />
      <ellipse cx="205" cy="236" rx="130" ry="17" fill="#293e2514" />
      {tea ? (
        <g>
          <path
            d="M145 58h112l-13 174h-86z"
            fill={kind === "lime" ? "#b3c869" : "#d6b484"}
            stroke="#fff"
            strokeWidth="7"
          />
          <path d="M148 81h106l-3 25H151z" fill="#f7f7df" opacity=".7" />
          <path d="M223 12l-18 118" stroke="#315b3b" strokeWidth="10" />
          {[0, 1, 2, 3, 4].map((i) => (
            <rect
              key={i}
              x={160 + (i % 2) * 40}
              y={120 + i * 16}
              width="27"
              height="23"
              rx="5"
              fill="#ffffff75"
              transform={`rotate(${i * 10} 200 150)`}
            />
          ))}
          <circle
            cx="250"
            cy="194"
            r="39"
            fill="#e9eeb4"
            stroke="#f8faf0"
            strokeWidth="5"
          />
          <circle cx="250" cy="194" r="29" fill="#a6c75b" />
          <path
            d="M250 166v55m-27-28h55m-47-19l38 39m-38 0l38-39"
            stroke="#edf2bb"
            strokeWidth="3"
          />
        </g>
      ) : (
        <g>
          <ellipse
            cx="200"
            cy="151"
            rx="147"
            ry="99"
            fill="#315738"
            opacity=".12"
          />
          <ellipse cx="200" cy="143" rx="143" ry="99" fill="#fdfcf7" />
          <ellipse
            cx="200"
            cy="143"
            rx="123"
            ry="81"
            fill={noodle ? "#b87c44" : salad ? "#bbce8c" : "#e9dbc1"}
          />
          {noodle ? (
            <g fill="none" stroke="#f4d79b" strokeWidth="6">
              {Array.from({ length: 9 }, (_, i) => (
                <path
                  key={i}
                  d={`M${110 + i * 9} 93c-65 86 108 3 40 107c100-66-75-5 62-99`}
                />
              ))}
            </g>
          ) : (
            Array.from({ length: 48 }, (_, i) => (
              <ellipse
                key={i}
                cx={106 + ((i * 37) % 188)}
                cy={89 + ((i * 23) % 108)}
                rx={salad ? 14 : 5}
                ry={salad ? 8 : 2.5}
                fill={
                  salad ? ["#58823b", "#8eaf54", "#b6c874"][i % 3] : "#f7edd6"
                }
                transform={`rotate(${i * 19} ${106 + ((i * 37) % 188)} ${89 + ((i * 23) % 108)})`}
              />
            ))
          )}
          <g transform="rotate(-18 170 140)">
            {[0, 1, 2, 3].map((i) => (
              <rect
                key={i}
                x={106 + i * 27}
                y={103}
                width="28"
                height="84"
                rx="10"
                fill={kind === "beef" ? "#89552c" : "#bd733b"}
                stroke="#f2c68d"
                strokeWidth="3"
              />
            ))}
          </g>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <circle
                cx={246 + (i % 2) * 27}
                cy={102 + Math.floor(i / 2) * 29}
                r="19"
                fill="#518148"
              />
              <circle
                cx={242 + (i % 2) * 27}
                cy={98 + Math.floor(i / 2) * 29}
                r="12"
                fill="#78a15b"
              />
            </g>
          ))}
          <ellipse cx="199" cy="171" rx="28" ry="20" fill="#f8e9b5" />
          <ellipse cx="200" cy="169" rx="13" ry="11" fill="#e6ac3b" />
          <circle cx="123" cy="178" r="17" fill="#ce5942" />
          <path
            d="M110 177l23 3m-13-16l4 25"
            stroke="#e78c63"
            strokeWidth="3"
          />
          <g fill="#315e3c">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <ellipse
                key={i}
                cx={151 + i * 12}
                cy={89 + (i % 2) * 18}
                rx="6"
                ry="3"
                transform={`rotate(${i * 27} ${151 + i * 12} ${89 + (i % 2) * 18})`}
              />
            ))}
          </g>
        </g>
      )}
      <path
        d="M322 77l24 135m-12-137l24 134"
        stroke="#836b4e"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}
