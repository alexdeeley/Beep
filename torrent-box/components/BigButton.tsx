import type { ButtonHTMLAttributes } from 'react';

type Variant = 'default' | 'primary' | 'danger' | 'danger-solid' | 'quiet';

export function BigButton({ variant = 'default', huge = false, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; huge?: boolean }) {
  const v = variant === 'primary' ? 'primary' : variant === 'danger' ? 'danger' : variant === 'danger-solid' ? 'danger solid' : variant === 'quiet' ? 'quiet' : '';
  return <button type="button" {...rest} className={`btn ${v} ${huge ? 'huge' : ''} ${className}`.trim()} />;
}
