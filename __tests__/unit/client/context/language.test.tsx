import React from 'react'
import { render, act } from '@testing-library/react'
import i18next from 'i18next'
import LanguageProvider, { applyDocumentLanguage } from '@/client/context/language'
import { languages } from '@/client/i18n'
import { Tabs, TabsList, TabsTrigger } from '@/client/components/ui/tabs'

describe('Language context', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('lang')
    document.documentElement.removeAttribute('dir')
  })

  it('lists Arabic among the supported languages', () => {
    expect(languages).toContain('ar')
  })

  it('sets lang and dir=rtl for Arabic', () => {
    applyDocumentLanguage('ar')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
  })

  it('sets lang and dir=ltr for English', () => {
    applyDocumentLanguage('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('does nothing without a language', () => {
    applyDocumentLanguage(undefined)
    expect(document.documentElement.hasAttribute('dir')).toBe(false)
  })

  it('updates the document when the language changes', async () => {
    render(
      <LanguageProvider>
        <div />
      </LanguageProvider>
    )

    await act(async () => {
      await i18next.changeLanguage('ar')
    })
    expect(document.documentElement.dir).toBe('rtl')
    expect(document.documentElement.lang).toBe('ar')

    await act(async () => {
      await i18next.changeLanguage('en')
    })
    expect(document.documentElement.dir).toBe('ltr')
    expect(document.documentElement.lang).toBe('en')
  })

  it('gives Radix the text direction and follows language changes', async () => {
    render(
      <LanguageProvider>
        <Tabs defaultValue='a'>
          <TabsList>
            <TabsTrigger value='a'>A</TabsTrigger>
          </TabsList>
        </Tabs>
      </LanguageProvider>
    )

    await act(async () => {
      await i18next.changeLanguage('ar')
    })
    expect(document.querySelector('[data-slot="tabs"]')?.getAttribute('dir')).toBe('rtl')

    await act(async () => {
      await i18next.changeLanguage('en')
    })
    expect(document.querySelector('[data-slot="tabs"]')?.getAttribute('dir')).toBe('ltr')
  })
})
