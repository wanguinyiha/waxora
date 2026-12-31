import { HONEYPOT_FIELD } from "@/lib/honeypot";

type HoneypotInputProps = {
  value?: string;
  onChange?: (value: string) => void;
};

export default function HoneypotInput({ value, onChange }: HoneypotInputProps) {
  return (
    <input
      type="text"
      name={HONEYPOT_FIELD}
      value={value}
      onChange={onChange && ((event) => onChange(event.target.value))}
      tabIndex={-1}
      autoComplete="off"
      aria-hidden="true"
      className="hidden"
    />
  );
}
