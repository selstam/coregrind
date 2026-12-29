import { CalendarPlus } from 'lucide-react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

it('names the dialog after its title and has one close button', () => {
  const html = renderToStaticMarkup(
    <Dialog title="Revoke ticket?" size="small" onClose={() => {}}>
      <p>The link will stop working.</p>
    </Dialog>,
  )

  const id = html.match(/<dialog[^>]* aria-labelledby="([^"]+)"/)?.[1]
  expect(html).toContain(`id="${id}">Revoke ticket?</h2>`)
  expect(html).toContain('class="dialog dialog--small"')
  expect(html).not.toContain('aria-describedby')
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).toMatch(/<button type="button"[^>]* aria-label="Close"><svg/)
})

it('shows an optional icon and describes the dialog with its subtitle', () => {
  const html = renderToStaticMarkup(
    <Dialog
      title="Subscribe to calendar"
      subtitle="Keep your training schedule in sync."
      icon={<Icon icon={CalendarPlus} size="tile" />}
      size="large"
      onClose={() => {}}
    >
      <p>Off</p>
    </Dialog>,
  )

  const id = html.match(/<dialog[^>]* aria-describedby="([^"]+)"/)?.[1]
  expect(html).toContain(`id="${id}">Keep your training schedule in sync.</p>`)
  expect(html).toContain('dialog__icon')
})

it('has larger buttons only when asked for the training controls', () => {
  const render = (controls?: 'training') => renderToStaticMarkup(
    <Dialog title="End this workout?" size="medium" controls={controls} onClose={() => {}}>
      <p>Save your progress.</p>
    </Dialog>,
  )

  expect(render('training')).toContain('class="dialog dialog--medium dialog--training"')
  expect(render()).not.toContain('dialog--training')
})
