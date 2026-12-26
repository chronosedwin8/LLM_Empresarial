<script lang="ts">
/** Trazos de 24 × 24. El nombre accesible y la ayuda van en el botón. */
export type IconName = keyof typeof PATHS;
const PATHS = {
  attach: "M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2",
  library: "M3 19V6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 11h18",
  image: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8.5 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15.5l-5-5L5.5 20",
  slides: "M3 4h18M4.5 4v11h15V4M12 15v3M8 21l4-3 4 3M8.5 11.5V10M12 11.5V7.5M15.5 11.5V9",
  template: "M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14.5 3v4.5H19M8.5 12h7M8.5 16h4",
  chat: "M4 5h16v11H9l-5 4z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 2.6 4 5.6 4 9s-1 6.4-4 9c-3-2.6-4-5.6-4-9s1-6.4 4-9z",
  pen: "M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17zM14.5 7.5l3 3",
  cap: "M12 4L1.5 9.5 12 15l10.5-5.5zM6 12v5c3.5 3 8.5 3 12 0v-5M22.5 9.5V16",
  search: "M13 21H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h8l5 5v2M14 3v5h5M15.5 18a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17.7 17.2L21 20.5",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12h.01",
  money: "M3 6h18v12H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6.5 12h.01M17.5 12h.01",
  cart: "M3 4h2.5l2 11h10l2.5-8H6.3M9 19.5h.01M16.5 19.5h.01",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.3M18 14.5a6.5 6.5 0 0 1 3.5 5.5",
  scale: "M12 3v18M7 21h10M5 6h14M5 6l-3 7a3.2 3.2 0 0 0 6 0zM19 6l-3 7a3.2 3.2 0 0 0 6 0z",
  project: "M4 4v16h16M8 8h6M10 12h7M13 16h6",
  flow: "M8.5 3h7v5h-7zM3 16h7v5H3zM14 16h7v5h-7zM12 8v4M6.5 16v-4h11v4",
  megaphone: "M4 10v4h3l9 5V5l-9 5zM19 9a4 4 0 0 1 0 6M8 14.5V19h3",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15",
  data: "M4 20h16M6.5 16v-5M12 16V5M17.5 16V9",
  send: "M12 19V5M5.5 11.5L12 5l6.5 6.5",
  stop: "M7 7h10v10H7z",
};
</script>
<script setup lang="ts">
defineProps<{ name: keyof typeof PATHS }>();
</script>
<template>
  <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="PATHS[name]" /></svg>
</template>
