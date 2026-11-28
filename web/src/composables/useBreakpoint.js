import { ref, onMounted, onUnmounted } from 'vue'

/**
 * Responsive breakpoint detection composable
 * Usage: const { isMobile, isTablet, isDesktop } = useBreakpoint()
 */
export function useBreakpoint() {
  const isMobile = ref(false)
  const isTablet = ref(false)
  const isDesktop = ref(true)
  const width = ref(0)

  const update = () => {
    width.value = window.innerWidth
    isMobile.value = width.value < 768
    isTablet.value = width.value >= 768 && width.value < 992
    isDesktop.value = width.value >= 992
  }

  onMounted(() => {
    update()
    window.addEventListener('resize', update)
  })

  onUnmounted(() => {
    window.removeEventListener('resize', update)
  })

  return { isMobile, isTablet, isDesktop, width }
}
