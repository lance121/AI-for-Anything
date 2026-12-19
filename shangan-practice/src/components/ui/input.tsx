import { forwardRef, type InputHTMLAttributes } from 'react'
import { cn } from '../../lib/utils'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'h-10 w-full rounded-lg border border-stone-200 bg-white px-3 text-sm text-ink outline-none transition focus:border-teal-700 focus:ring-2 focus:ring-teal-700/10',
        className,
      )}
      {...props}
    />
  ),
)

Input.displayName = 'Input'
