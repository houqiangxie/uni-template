import * as pagesjson from "@/pages.json";
import { t } from '@/locale'
import { routeTitleMap } from '@/locale/route-map'
import { appTitle, enableI18n } from '@/utils/config'
export const getCurrentRoute = (): string => {
    const pages = getCurrentPages();
    if (!pages.length) return '';
    // 获取当前页面对象
    const currentPage = pages[pages.length - 1];
    return currentPage.route ?? '';
}
export const useNavbarStore = defineStore('navbar', () => {
    const title = ref('')
    const showLeftButton = ref(true)
    const config = ref({})
    const hideNavbar = ref(false)
    const isTab = ref(false)

    /**
     * 按路由缓存动态设置的导航栏标题。
     * key = page.route（如 "pages-test/pages/com-select-demo/index"），
     * value = 动态设置的 title 字符串。
     *
     * 解决的问题：
     * - 原来 setTitle 靠修改 pages.json 导入对象引用来"持久化"动态标题，
     *   脆弱且在页面返回时容易被 setPageConfig 从 pages.json 重读覆盖；
     * - 现在改为独立的 Map 缓存，setPageConfig 优先读取动态缓存，
     *   确保页面跳转后返回能恢复用户动态设置的标题。
     */
    const dynamicTitleMap = new Map<string, string>()

    // 更新菜单信息
    const setPageConfig = () => {
        let rawTitle = ''
        const currentRoute: string = getCurrentRoute()

        // 1) 优先使用动态设置的标题（如果有的话）
        const dynamicTitle = dynamicTitleMap.get(currentRoute)
        if (dynamicTitle) {
            rawTitle = dynamicTitle
        }
        else {
            // 2) 回退到 pages.json 静态配置
            if (pagesjson.pages) {
                pagesjson.pages.forEach((page: Record<string, any>) => {
                    if (page.path === currentRoute) {
                        rawTitle = page.style?.navigationBarTitleText || '';
                        config.value = page
                    }
                });
            }
            if (!rawTitle && pagesjson.subPackages) {
                pagesjson.subPackages.forEach((pkg: Record<string, any>) => {
                    pkg.pages.forEach((page: Record<string, any>) => {
                        if (`${pkg.root}/${page.path}` === currentRoute) {
                            rawTitle = page.style?.navigationBarTitleText || '';
                            config.value = page
                        }
                    });
                });
            }
        }

        const cfg = config.value as Record<string, any>
        hideNavbar.value = cfg?.meta?.hideNavbar ?? false
        showLeftButton.value = cfg?.meta?.showLeftButton ?? true
        isTab.value = cfg?.style?.isTab ?? false

        // 翻译导航栏标题（未启用多语言时使用 pages.json 中的静态标题）
        let translatedTitle = rawTitle || appTitle
        if (enableI18n && !dynamicTitle) {
            // 动态设置的 title 不再走 i18n 翻译（用户已明确指定）
            const titleKey: string | undefined = routeTitleMap[currentRoute]
            translatedTitle = titleKey ? t(titleKey) : (rawTitle || t('route.appName'))
        }
        title.value = translatedTitle
        if (translatedTitle && !hideNavbar.value)
            setNavigationBarTitle(translatedTitle)

        // 自动清理：移除已不在页面栈中的路由对应的动态 title 缓存
        // 覆盖 navigateBack / redirectTo / reLaunch 等销毁场景
        autoStaleTitleCleanup()
    }

    /** 清理已离开页面栈的路由对应的动态 title 缓存 */
    const autoStaleTitleCleanup = () => {
        const pages = getCurrentPages()
        const liveRoutes = new Set(pages.map(p => p.route))
        for (const routeKey of dynamicTitleMap.keys()) {
            if (!liveRoutes.has(routeKey)) {
                dynamicTitleMap.delete(routeKey)
            }
        }
    }

    /**
     * 动态设置当前页面导航栏标题，并按路由缓存。
     * 页面返回时 setPageConfig 会优先使用此缓存值。
     */
    const setTitle = (t: string) => {
        const currentRoute = getCurrentRoute()
        if (currentRoute) {
            dynamicTitleMap.set(currentRoute, t)
        }
        setNavigationBarTitle(t)
        title.value = t
    }

    /** 清除当前页面的动态标题缓存（页面不再需要时调用） */
    const clearTitle = (route?: string) => {
        const target = route ?? getCurrentRoute()
        if (target) dynamicTitleMap.delete(target)
    }

    return { title, showLeftButton, config, setPageConfig, setTitle, clearTitle, hideNavbar, isTab }
})