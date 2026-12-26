export default async (t) => {
  await t.eval(`location.reload()`);
  await t.sleep(5200);
  const chip = await t.eval(`document.querySelector('.st-chip.lb')?.textContent?.trim()`);
  await t.eval(`document.querySelector('.st-chip.lb')?.click()`);
  await t.sleep(600);
  const head = await t.eval(`document.querySelector('.modal-head .modal-sub')?.textContent?.trim()`);
  const bad = await t.eval(`[...document.querySelectorAll('.insp-row:not(.ok)')].map((r) => r.className.replace('insp-row','').trim()+' | '+r.querySelector('b')?.textContent+' | '+(r.querySelector('em')?.textContent||'').slice(0,60))`);
  return { chip, head, bad };
};
