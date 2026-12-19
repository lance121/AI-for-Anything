import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '../../lib/utils'

type Variant = 'default' | 'outline' | 'ghost' | 'danger' | 'soft'
type Size = 'default' | 'sm' | 'lg' | 'icon'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
}

const variants: Record<Variant, string> = {
  default: 'bg-teal-700 text-white hover:bg-teal-800 shadow-sm',
  outline: 'border border-stone-200 bg-white text-ink hover:border-teal-700 hover:text-teal-700',
  ghost: 'text-stone-600 hover:bg-stone-100 hover:text-ink',
  danger: 'bg-red-50 text-rust hover:bg-red-100',
  soft: 'bg-teal-50 text-teal-800 hover:bg-teal-100',
}

const sizes: Record<Size, string> = {
  default: 'h-10 px-4',
  sm: 'h-8 px-3 text-xs',
  lg: 'h-12 px-6 text-base',
  icon: 'h-10 w-10',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30 disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  ),
)

Button.displayName = 'Button'
