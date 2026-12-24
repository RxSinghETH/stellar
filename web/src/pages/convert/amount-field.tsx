interface Props {
  label: string;
  unit: string;
  value: string;
  onChange: (value: string) => void;
}

export function AmountField({ label, unit, value, onChange }: Props) {
  return (
    <label className="amount-field">
      <span>{label}</span>
      <input inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} autoComplete="off" />
      <b>{unit}</b>
    </label>
  );
}
