import { Home } from "./page"
import { view } from "./view/shell"

export const start = () => [view(), Home.view()]
