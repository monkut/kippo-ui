import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { normalizeDigits } from "./utils";

type HoursInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "onChange" | "onCompositionStart" | "onCompositionEnd"
> & {
  value: string;
  /** Called with half-width digits only (full-width digits converted, other chars stripped). Not called
   * while the text has a decimal separator: the input is then invalid, see `isHoursInputValid`. */
  onValueChange: (digits: string) => void;
};

const DECIMAL_SEPARATOR = /[.,．，。、]/;
const WHOLE_NUMBERS_ONLY = "整数で入力してください（小数は使えません）";

/** False while a {@link HoursInput} shows text that is not a whole number; tells the user why. */
export function isHoursInputValid(input: HTMLInputElement | null | undefined): boolean {
  return input ? input.reportValidity() : true;
}

/**
 * Numeric hours input that is safe for Japanese IME entry.
 *
 * While an IME composition is active the raw composing text is shown untouched;
 * normalizing (and re-rendering) mid-composition makes the browser re-insert the
 * committed text, so typing `８` produced `88`. The value is normalized once the
 * composition ends.
 *
 * Only whole numbers are stored. "7.5" stays visible and makes the input invalid: dropping the
 * separator would turn it into 75. A form is then not submitted; other callers check
 * {@link isHoursInputValid} before they save.
 */
export function HoursInput({ value, onValueChange, className = "", ...rest }: HoursInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [composingValue, setComposingValue] = useState<string | null>(null);
  const [rejectedValue, setRejectedValue] = useState<string | null>(null);

  const handleText = (input: HTMLInputElement) => {
    const text = input.value;
    if (DECIMAL_SEPARATOR.test(text)) {
      setRejectedValue(text);
      input.setCustomValidity(WHOLE_NUMBERS_ONLY);
      input.reportValidity();
      return;
    }
    input.setCustomValidity("");
    setRejectedValue(null);
    onValueChange(normalizeDigits(text));
  };

  // A new value from the caller replaces the rejected text.
  useEffect(() => {
    inputRef.current?.setCustomValidity("");
    setRejectedValue(null);
  }, [value]);

  return (
    <input
      {...rest}
      ref={inputRef}
      className={`${className} aria-invalid:border-red-500 aria-invalid:text-red-600`}
      aria-invalid={rejectedValue !== null}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={composingValue ?? rejectedValue ?? value}
      onChange={(e) => {
        if ((e.nativeEvent as InputEvent).isComposing) {
          setComposingValue(e.target.value);
          return;
        }
        handleText(e.target);
      }}
      onCompositionStart={(e) => setComposingValue(e.currentTarget.value)}
      onCompositionEnd={(e) => {
        setComposingValue(null);
        handleText(e.currentTarget);
      }}
    />
  );
}
