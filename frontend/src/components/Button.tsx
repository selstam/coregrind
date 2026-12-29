import type { ComponentProps } from 'react'
import { Link } from 'react-router-dom'

interface ButtonStyle {
  variant: 'primary' | 'secondary' | 'text' | 'danger'
  /** Large is for the one main action on Dashboard, detail pages and sign-in, and buttons beside it. */
  size?: 'standard' | 'large'
  /** Fills a danger button. Use it only for the final confirmation. */
  confirm?: boolean
}

function buttonClass({
  variant,
  size,
  confirm,
  className,
}: ButtonStyle & { className?: string }) {
  return [
    'button',
    `button--${variant}`,
    size === 'large' && 'button--large',
    confirm && 'button--confirm',
    className,
  ]
    .filter(Boolean)
    .join(' ')
}

export function Button({
  variant,
  size,
  confirm,
  className,
  type = 'button',
  ...props
}: ButtonStyle & ComponentProps<'button'>) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, confirm, className })}
      {...props}
    />
  )
}

type ButtonLinkProps = ButtonStyle &
  (ComponentProps<typeof Link> | (ComponentProps<'a'> & { href: string }))

/** Takes `to` for a page in the app, or `href` for downloads and other sites. */
export function ButtonLink({
  variant,
  size,
  confirm,
  className,
  ...props
}: ButtonLinkProps) {
  const classes = buttonClass({ variant, size, confirm, className })
  return 'to' in props ? (
    <Link className={classes} {...props} />
  ) : (
    <a className={classes} {...props} />
  )
}
