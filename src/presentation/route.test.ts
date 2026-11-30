import { describe, expect, it } from 'vitest'
import { handoffQuery, parseHandoff, parseRoute, routeHash, withoutHandoff } from './route'

describe('parseRoute', () => {
  it('reads the three pages', () => {
    expect(parseRoute('')).toEqual({ page: 'home', focus: null })
    expect(parseRoute('#/')).toEqual({ page: 'home', focus: null })
    expect(parseRoute('#/hosts')).toEqual({ page: 'hosts', focus: null })
    expect(parseRoute('#/topology')).toEqual({ page: 'topology', focus: null })
    expect(parseRoute('#/topology/')).toEqual({ page: 'topology', focus: null })
    expect(parseRoute('#/arp')).toEqual({ page: 'arp', focus: null })
    expect(parseRoute('#/home')).toEqual({ page: 'home', focus: null })
    expect(parseRoute('#/elsewhere')).toEqual({ page: 'home', focus: null })
  })

  it('reads the focus parameter on Hosts and Topology', () => {
    expect(parseRoute('#/hosts?focus=12')).toEqual({ page: 'hosts', focus: '12' })
    // Hosts used to be the root: old links with a focus still open Hosts.
    expect(parseRoute('#/?focus=12')).toEqual({ page: 'hosts', focus: '12' })
    expect(parseRoute('#/topology?focus=7&x=1')).toEqual({ page: 'topology', focus: '7' })
  })

  it('ignores an empty or malformed focus, and any focus on ARP', () => {
    expect(parseRoute('#/?focus=').focus).toBeNull()
    expect(parseRoute('#/?focus=a"b').focus).toBeNull()
    expect(parseRoute('#/topology?other=1').focus).toBeNull()
    expect(parseRoute('#/arp?focus=3')).toEqual({ page: 'arp', focus: null })
    expect(parseRoute('#/home?focus=3')).toEqual({ page: 'home', focus: null })
  })

  it('round-trips with routeHash', () => {
    expect(routeHash('home')).toBe('#/')
    expect(routeHash('hosts')).toBe('#/hosts')
    expect(routeHash('topology', '12')).toBe('#/topology?focus=12')
    expect(routeHash('arp')).toBe('#/arp')
    expect(parseRoute(routeHash('hosts', '5'))).toEqual({ page: 'hosts', focus: '5' })
  })
})

describe('handoff from the public page', () => {
  it('reads the language and the edit request', () => {
    expect(parseHandoff('#/?edit=1&lang=uk')).toEqual({ lang: 'uk', edit: true })
    expect(parseHandoff('#/hosts?lang=en')).toEqual({ lang: 'en', edit: false })
    expect(parseHandoff('#/?lang=de&edit=yes')).toEqual({ lang: null, edit: false })
    expect(parseHandoff('#/')).toEqual({ lang: null, edit: false })
  })

  it('leaves the page and the focus as they are', () => {
    expect(parseRoute('#/?edit=1&lang=uk')).toEqual({ page: 'home', focus: null })
    expect(parseRoute('#/hosts?lang=uk')).toEqual({ page: 'hosts', focus: null })
  })

  it('is removed from the address, other parameters kept', () => {
    expect(withoutHandoff('#/?edit=1&lang=uk')).toBe('#/')
    expect(withoutHandoff('#/hosts?focus=12&lang=en')).toBe('#/hosts?focus=12')
    expect(withoutHandoff('#/arp')).toBe('#/arp')
  })

  it('builds the query of a link', () => {
    expect(handoffQuery('uk')).toBe('?lang=uk')
    expect(handoffQuery('en', true)).toBe('?edit=1&lang=en')
  })
})
