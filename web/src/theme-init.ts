// Applies the saved theme before first paint to avoid a light/dark flash.
const saved = localStorage.getItem('osa-theme');
if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
