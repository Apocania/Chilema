import { Minus, Plus } from "lucide-react";
export function QuantityStepper({
  value,
  max = 99,
  min = 0,
  disabled = false,
  onChange,
}: {
  value: number;
  max?: number;
  min?: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <span className="qty-stepper">
      <button
        type="button"
        aria-label="减少一份"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={15} />
      </button>
      <b>{value}</b>
      <button
        type="button"
        aria-label="增加一份"
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={15} />
      </button>
    </span>
  );
}
