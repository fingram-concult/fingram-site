export const SITE = {
  name: 'Финграм',
  tagline: 'Личные финансы без хаоса',
  description:
    'Бесплатный трекер доходов, расходов и капитала на вашей Google Таблице. Блог о деньгах, привычках и решениях.',
  author: 'Александр Гладких',
  authorRole: 'аналитик данных, психолог',
  email: 'gladkikh.consult@mail.ru',
  vk: 'https://vk.ru/gladkikh_consult',
  b17: 'https://www.b17.ru/agladkih/',
  profi: 'https://profi.ru/profile/GladkikhAA22/',
  stepik: 'https://stepik.org/course/284858/promo',
  donate: 'https://pay.cloudtips.ru/p/b543e04e',
  introMeeting: '15–20 минут',
  introPrice: 'Бесплатно',
  priceFirst: 1500,
  priceNext: 2000,
  duration: '50 минут',
  schedule: 'будни после 19:00 Мск, выходные — по договорённости',
  metrikaId: 110540800,
};

export function consultMailto() {
  const subject = 'Консультация по личным финансам';
  const body = [
    'Здравствуйте, Александр!',
    '',
    'Хочу записаться на консультацию.',
    '',
    'Что хочу обсудить:',
    '',
    'Удобное время:',
    '',
  ].join('\n');
  return `mailto:${SITE.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function formatPrice(value: number) {
  return new Intl.NumberFormat('ru-RU').format(value) + ' ₽';
}

export function formatDate(date: Date) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}
