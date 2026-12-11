import {type ReactNode, useMemo} from 'react';
import {
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type TextStyle,
} from 'react-native';
import {Renderer, useMarkdown, type MarkedStyles} from 'react-native-marked';

import {warmColors} from '@/constants/warmTheme';

type ChatMessageTextProps = {
  role: 'assistant' | 'user';
  text: string;
};

const markdownTheme = {
  colors: {
    border: warmColors.border,
    code: warmColors.muted,
    link: warmColors.foreground,
    text: warmColors.foreground,
  },
  spacing: {xs: 2, s: 4, m: 6, l: 8},
};

const markdownStyles: MarkedStyles = StyleSheet.create({
  text: {color: warmColors.foreground, fontSize: 14, lineHeight: 20},
  strong: {fontWeight: '700'},
  em: {fontStyle: 'italic'},
  paragraph: {marginBottom: 6, paddingVertical: 0},
  h1: {fontSize: 20, fontWeight: '700', lineHeight: 26, marginVertical: 4},
  h2: {fontSize: 18, fontWeight: '700', lineHeight: 24, marginVertical: 4},
  h3: {fontSize: 16, fontWeight: '700', lineHeight: 22, marginVertical: 3},
  h4: {fontSize: 15, fontWeight: '700', lineHeight: 21, marginVertical: 3},
  h5: {fontSize: 14, fontWeight: '700', lineHeight: 20, marginVertical: 2},
  h6: {fontSize: 14, fontWeight: '700', lineHeight: 20, marginVertical: 2},
  li: {color: warmColors.foreground, fontSize: 14, lineHeight: 20},
});

class ChatMarkdownRenderer extends Renderer {
  link(children: string | ReactNode[], _href: string, styles?: TextStyle) {
    return (
      <Text key={this.getKey()} selectable style={styles}>
        {children}
      </Text>
    );
  }

  image(_uri: string, alt?: string, _style?: ImageStyle, title?: string) {
    return (
      <Text key={this.getKey()} selectable style={markdownStyles.text}>
        {alt || title || ''}
      </Text>
    );
  }

  linkImage(
    _href: string,
    _imageUrl: string,
    alt?: string,
    _style?: ImageStyle,
    title?: string | null,
  ) {
    return this.image('', alt, undefined, title ?? undefined);
  }
}

export function ChatMessageText({role, text}: ChatMessageTextProps) {
  if (role === 'user') {
    return (
      <Text selectable style={styles.userMessage}>
        {text}
      </Text>
    );
  }

  return <AssistantMessageText text={text} />;
}

function AssistantMessageText({text}: {text: string}) {
  const renderer = useMemo(
    () => new ChatMarkdownRenderer({selectable: true}),
    [],
  );
  const elements = useMarkdown(text, {
    colorScheme: 'light',
    renderer,
    styles: markdownStyles,
    theme: markdownTheme,
  });

  return <View style={styles.markdown}>{elements}</View>;
}

const styles = StyleSheet.create({
  markdown: {flexShrink: 1, minWidth: 0},
  userMessage: {
    color: warmColors.primaryForeground,
    fontSize: 14,
    lineHeight: 20,
  },
});
