import { Icon } from './Icon'

interface Props {
  size?: 'sm' | 'md' | 'lg'
}

const SIZE_CLASSES = {
  sm: { box: 'w-8 h-8', icon: 'w-4 h-4' },
  md: { box: 'w-10 h-10', icon: 'w-5 h-5' },
  lg: { box: 'w-12 h-12', icon: 'w-6 h-6' },
}

export function SavedMessagesAvatar({ size = 'md' }: Props) {
  const { box, icon } = SIZE_CLASSES[size]
  return (
    <div
      aria-hidden="true"
      className={`${box} rounded-full bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg flex items-center justify-center shrink-0`}
    >
      <Icon name="bookmark" className={icon} />
    </div>
  )
}
