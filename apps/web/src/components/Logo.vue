<script setup lang="ts">
defineOptions({ inheritAttrs: false });
import { brand, image } from "../brand";
</script>
<!-- Color sobre fondo claro y blanco sobre fondo oscuro, como pide el manual. Nunca se deforma. -->
<template>
  <picture v-if="brand.files.includes('logo.png')" class="contents">
    <source v-if="brand.files.includes('logo-blanco.png')" :srcset="image('logo-blanco.png')" media="(prefers-color-scheme: dark)" />
    <img :src="image('logo.png')" :alt="brand.name" class="w-auto object-contain object-left" v-bind="$attrs" />
  </picture>
</template>
