import type {ReactElement} from 'react';
import type {ReactTestInstance, ReactTestRenderer} from 'react-test-renderer';
import {Image, Text} from 'react-native';

import {ChatMessageText} from '../ChatMessageText';

/* eslint-disable @typescript-eslint/no-require-imports */
const {
  act,
  create,
}: {
  act: (callback: () => void) => void;
  create: (element: ReactElement) => ReactTestRenderer;
} = require('jest-expo/node_modules/react-test-renderer');

const textContent = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(textContent).join('');
  if (value && typeof value === 'object' && 'props' in value) {
    return textContent((value as {props: {children?: unknown}}).props.children);
  }
  return '';
};

const findTextNodes = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Text as never) as ReactTestInstance[];

const renderMessage = (role: 'assistant' | 'user', text: string) => {
  let tree: ReturnType<typeof create>;
  act(() => {
    tree = create(<ChatMessageText role={role} text={text} />);
  });
  return tree!;
};

describe('ChatMessageText', () => {
  it('renders assistant Markdown without its formatting markers', () => {
    const tree = renderMessage(
      'assistant',
      'W tym tygodniu (07–11.12.2026) wydałeś **14 177,31** w **13 wydatkach**.',
    );
    const textNodes = findTextNodes(tree);

    const renderedText = textNodes
      .map(node => textContent(node.props.children))
      .join('');

    expect(renderedText).toContain(
      'W tym tygodniu (07–11.12.2026) wydałeś 14 177,31 w 13 wydatkach.',
    );
    expect(renderedText).not.toContain('**');
    expect(
      textNodes.find(node => textContent(node.props.children) === '14 177,31')
        ?.props.style,
    ).toEqual(expect.objectContaining({fontWeight: '700'}));
  });

  it('keeps headings and lists readable', () => {
    const tree = renderMessage(
      'assistant',
      '# Podsumowanie\n\n- Pierwszy wydatek\n- Drugi wydatek',
    );
    const textNodes = findTextNodes(tree);

    expect(
      textNodes.map(node => textContent(node.props.children)).join(''),
    ).toContain('Podsumowanie');
    expect(
      textNodes.map(node => textContent(node.props.children)).join(''),
    ).toContain('Pierwszy wydatek');
    expect(
      textNodes.map(node => textContent(node.props.children)).join(''),
    ).toContain('Drugi wydatek');
    expect(
      textNodes.find(
        node => textContent(node.props.children) === 'Podsumowanie',
      )?.props.style,
    ).toEqual(expect.objectContaining({fontSize: 20, lineHeight: 26}));
  });

  it('keeps links and images as selectable text without opening or fetching them', () => {
    const tree = renderMessage(
      'assistant',
      '[Budżet](https://example.com) ![Wykres](https://example.com/chart.png)',
    );
    const textNodes = findTextNodes(tree);
    const renderedText = textNodes
      .map(node => textContent(node.props.children))
      .join('');

    expect(renderedText).toContain('Budżet');
    expect(renderedText).toContain('Wykres');
    expect(textNodes.every(node => node.props.selectable)).toBe(true);
    expect(textNodes.every(node => !node.props.onPress)).toBe(true);
    expect(tree.root.findAllByType(Image as never)).toHaveLength(0);
  });

  it('leaves user message markers as literal selectable text', () => {
    const tree = renderMessage('user', '**14 177,31** w **13 wydatkach**');
    const textNode = tree.root.findByType(Text as never) as ReactTestInstance;

    expect(textContent(textNode.props.children)).toBe(
      '**14 177,31** w **13 wydatkach**',
    );
    expect(textNode.props.selectable).toBe(true);
  });
});
