import { useState, type ComponentProps } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';

type SecretInputProps = Omit<ComponentProps<'input'>, 'type'> & { label?: string };

export function SecretInput({ label = '密钥', ...props }: SecretInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="secret-input">
      <KeyRound size={17} aria-hidden="true" />
      <input autoComplete="new-password" spellCheck={false} {...props} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => setVisible((value) => !value)}
        aria-label={`${visible ? '隐藏' : '显示'}${label}`}
      >
        {visible ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </div>
  );
}
