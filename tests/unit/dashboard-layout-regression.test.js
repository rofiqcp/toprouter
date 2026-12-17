import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const layout=readFileSync(new URL('../../src/shared/components/layouts/DashboardLayout.js',import.meta.url),'utf8');
const header=readFileSync(new URL('../../src/shared/components/Header.js',import.meta.url),'utf8');
describe('dashboard navigation source regression',()=>{
 it('mounts only one sidebar across breakpoints',()=>expect(layout.match(/<Sidebar\b/g)).toHaveLength(1));
 it('provides a labelled mobile menu with expanded state',()=>{expect(header).toContain('aria-label="Open navigation"');expect(header).toContain('aria-expanded={menuOpen}');});
 it('keeps search on its own row on narrow screens',()=>expect(header).toContain('order-last w-full md:order-none md:w-[220px]'));
 it('assigns a page title to the all-models route',()=>expect(header).toContain('title: "All Models"'));
});
