import { DESKS, type DeskName } from "../../lib/desks.ts";

interface Props {
  value: DeskName;
  onChange: (name: DeskName) => void;
  disabled: boolean;
}

export function DeskPicker({ value, onChange, disabled }: Props) {
  return (
    <fieldset className="desk-picker" disabled={disabled}>
      <legend className="visually-hidden">Which desk?</legend>
      {Object.values(DESKS).map((desk) => (
        <label key={desk.name}>
          <input type="radio" name="desk" checked={value === desk.name} onChange={() => onChange(desk.name)} />
          <span>{desk.title}</span>
        </label>
      ))}
      <p>{DESKS[value].about}</p>
    </fieldset>
  );
}
