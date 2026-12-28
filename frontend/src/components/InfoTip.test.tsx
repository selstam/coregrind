import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { InfoTip } from './InfoTip'

test('is a named, closed button until opened', () => {
  const markup = renderToStaticMarkup(
    <InfoTip label="CP">Critical power is …</InfoTip>,
  )

  expect(markup).toContain('aria-label="What is CP?"')
  expect(markup).toContain('aria-expanded="false"')
  expect(markup).toContain('role="status"')
  expect(markup).not.toContain('Critical power is')
})
