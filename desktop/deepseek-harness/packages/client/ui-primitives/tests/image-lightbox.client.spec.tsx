// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { ImageLightbox } from '../src/ImageLightbox.tsx'

afterEach(cleanup)

const labels = {
  dialog: '原图预览', close: '关闭原图预览', download: '下载图片',
  controls: '图片缩放控制', menu: '缩放比例', out: '缩小', into: '放大',
  value: (percent: number) => `${String(percent)}%`,
}

describe('ImageLightbox', () => {
  it('focuses its close control, closes by button and Escape, and restores focus', () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const onClose = vi.fn()
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={onClose} />)
    const close = view.getByRole('button', { name: '关闭原图预览' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(window, { key: 'a' })
    expect(onClose).not.toHaveBeenCalled()
    const outerKey = vi.fn()
    document.body.addEventListener('keydown', outerKey)
    try {
      fireEvent.keyDown(close, { key: 'Escape' })
      expect(outerKey).not.toHaveBeenCalled()
    } finally { document.body.removeEventListener('keydown', outerKey) }
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(2)
    view.unmount()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('tolerates a focus owner it cannot restore (no active element at mount)', () => {
    // jsdom always reports body as the fallback active element; stub the
    // element-less state a detached focus can leave.
    Object.defineProperty(document, 'activeElement', { configurable: true, get: () => null })
    try {
      const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={vi.fn()} />)
      view.unmount()
    } finally {
      delete (document as { activeElement?: unknown }).activeElement
    }
  })

  it('closes on a mask press but not on a press over the image', () => {
    const onClose = vi.fn()
    const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={onClose} />)
    fireEvent.mouseDown(view.getByRole('img'))
    expect(onClose).not.toHaveBeenCalled()
    const mask = document.querySelector('[aria-hidden="true"]') as HTMLElement
    fireEvent.mouseDown(mask)
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(document.querySelector('[class*="imageViewport"]') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

it('leaves Escape to an open context menu before closing the image', () => {
  const onClose = vi.fn()
  const view = render(<ImageLightbox src="blob:original" alt="Image" labels={labels} onClose={onClose} />)
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.tabIndex = 0
  document.body.append(menu)
  menu.focus()
  try {
    fireEvent.keyDown(view.getByRole('button', { name: labels.close }), { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
  } finally { menu.remove() }
  fireEvent.keyDown(view.getByRole('button', { name: labels.close }), { key: 'Escape' })
  expect(onClose).toHaveBeenCalledOnce()
})

it('zooms the original image and downloads it with a safe filename', () => {
  const view = render(<ImageLightbox src="blob:original" alt="原图" downloadName="reports\\final.png" labels={labels} onClose={vi.fn()} />)
  const image = view.getByRole('img')
  fireEvent.click(view.getByRole('button', { name: labels.into }))
  expect(image.style.getPropertyValue('--image-zoom')).toBe('1.25')
  fireEvent.click(view.getByRole('button', { name: labels.menu }))
  fireEvent.click(view.getByRole('menuitem', { name: '100%' }))
  expect(image.style.getPropertyValue('--image-zoom')).toBe('1')
  const download = view.getByRole('link', { name: labels.download })
  expect(download.getAttribute('href')).toBe('blob:original')
  expect(download.getAttribute('download')).toBe('final.png')
})

it('traps keyboard focus inside the lightbox', () => {
  const view = render(<ImageLightbox src="blob:original" alt="原图" labels={labels} onClose={vi.fn()} />)
  const download = view.getByRole('link', { name: labels.download })
  const zoomIn = view.getByRole('button', { name: labels.into })
  download.focus()
  fireEvent.keyDown(download, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(zoomIn)
  fireEvent.keyDown(zoomIn, { key: 'Tab' })
  expect(document.activeElement).toBe(download)
})
