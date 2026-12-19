export const showcase = import.meta.env.MODE === 'showcase' || /^\/showcase\/?$/.test(window.location.pathname)
export const storagePrefix = showcase ? 'shuati.demo.' : 'shuati.'
