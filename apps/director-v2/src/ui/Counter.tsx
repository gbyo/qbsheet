import { Button, Group, Input, Label, NumberField } from 'react-aria-components';

interface CounterProps {
  label: string;
  value: number;
  min?: number;
  max: number;
  onChange: (value: number) => void;
}

/** A small whole number you can click up and down or type over. */
export function Counter({ label, value, min = 1, max, onChange }: CounterProps) {
  return (
    <NumberField
      className="counter setting"
      value={value}
      minValue={min}
      maxValue={max}
      onChange={(n) => !Number.isNaN(n) && onChange(n)}
    >
      <Label>{label}</Label>
      <Group className="counter-box">
        <Button slot="decrement">−</Button>
        <Input />
        <Button slot="increment">+</Button>
      </Group>
    </NumberField>
  );
}
