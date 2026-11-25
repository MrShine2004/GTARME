# Автомобили

В игре 20 серийных машин. Для каждой выбраны двигатель, коробка и тип кузова. Параметры хранятся в [каталоге](dist/car-models.js).

Мощность, момент, габариты и паспортная динамика взяты из указанных документов там, где они доступны для выбранной комплектации. Если документ даёт диапазон массы, берётся значение для лёгкой комплектации. Для колеи используется среднее между передней и задней осями, либо оценка по габаритам семейства. Клиренс приводится в условиях, указанных в соответствующем документе.

| Автомобиль и версия | Источник и уточнения |
| --- | --- |
| ВАЗ-21074, 1,6 л, 5МТ | [Руководство АВТОВАЗа для ВАЗ-2105 и ВАЗ-2107](https://expertvaz.ru/wp-content/uploads/lib/VAZ_2105.pdf). |
| Kia Rio IV, 1,6 MPI, 6МТ | [Брошюра Kia для России](https://cdn.kia.ru/master-data/brochures/Kia_Rio_New.pdf). Масса и колея заданы ориентировочно. |
| ВАЗ-2121, Нива 4×4, модификация 21214, 1,7 л, 5МТ | [Руководство Lada Niva Legend](https://static.lada.ru/files/manuals/lada_niva_legend_re_07_02_24.pdf) и [брошюра Lada](https://static.lada.ru/files/brochures/models_pdf/2021/Niva_Legend-brochures.pdf). Взята порожняя масса трёхдверной машины. |
| Hyundai Solaris II, 1,6 Gamma, 6МТ | [Спецификация в журнале Hyundai](https://www.hyundai.ru/media/downloads/hstory/hstory_2020_1.pdf) и [данные для России](https://www.hyundai.ru/news/hyundai-motor-sng-obyavlyaet-ceny-na-obnovlennyj-hyundai-solaris). |
| Renault Logan II, 1,6 K7M, 5МТ | [Прайс-лист Renault с техническими данными](https://cdn.group.renault.com/ren/ru/personal-cars/prices/2019/19_NEW_LOGAN-Pricelist-MY20190728.pdf.asset.pdf/9d4cd901ea.pdf). |
| Toyota Corolla E210, 1,6 л, 6МТ | [Прайс-лист Toyota для России](https://www.toyota.ru/media-show-pdf/corolla_pricelist.pdf?slug=edqa6q__corolla-pricelist.pdf). Максимальная скорость, разгон и колея заданы ориентировочно. |
| Ford Focus III, 1,5 EcoBoost, 6МТ | [Технические данные Ford Europe для пятидверного Focus](https://www.fordpresse.be/content/old/2014_pdf_2014-09-30_focus_2014_dossier_de_presse_lu-1.pdf). Клиренс задан ориентировочно. |
| ВАЗ-2114, модификация 21144, 1,6 л, 5МТ | [Руководство АВТОВАЗа для Lada Samara](https://dricar.ru/img/samara/book/rukovodstvo_po_ekspluatacii_lada_samara.pdf) и [справочник Минтранса России](https://mintrans.gov.ru/file/511428). |
| Volkswagen Polo, лифтбек, 1,6 MPI, 5МТ | [Программа продаж Volkswagen для России](https://vw-nn.ru/upload/dws-nocdn/models/prices/New_Polo_2020MY_price.pdf). Колея задана ориентировочно. |
| Chevrolet Niva, 2123, 1,7 л, 5МТ | [Руководство GM–АВТОВАЗ](https://carservic.ru/wp-content/uploads/2024/01/chevrolet_niva.pdf). |
| Lada Granta, седан, 1,6 8V, 5МТ | [Брошюра Lada Granta](https://static.lada.ru/files/brochures/models_pdf/Granta_sedan-brochures.pdf). Выбрана версия 87 л. с. |
| Lada Priora 2170, 1,6 16V, 5МТ | [Руководство Lada Priora](https://static.lada.ru/files/manuals/lada_priora_re_09-03-2017.pdf). Выбран двигатель ВАЗ-21126. Разгон и максимальная скорость заданы ориентировочно. |
| Lada Vesta NG, седан, 1,6 16V, 5МТ | [Брошюра Lada Vesta](https://static.lada.ru/files/brochures/models_pdf/2024/Vesta-brochures.pdf). Выбран двигатель ВАЗ-21129. Масса и колея заданы ориентировочно. |
| ВАЗ-2109, модификация 21093, 1,5 л, 5МТ | [Руководство по ремонту АВТОВАЗа](https://expertvaz.ru/wp-content/uploads/lib/VAZ-2108-2109.pdf). Выбран двигатель ВАЗ-21083. |
| ВАЗ-2110, модификация 21104, 1,6 16V, 5МТ | [Руководство АВТОВАЗа для Lada 110](https://ftp1.autoinfo24.ru/files/%D0%A0%D1%83%D0%BA%D0%BE%D0%B2%D0%BE%D0%B4%D1%81%D1%82%D0%B2%D0%B0/%D0%9E%D1%82%D0%B5%D1%87%D0%B5%D1%81%D1%82%D0%B2%D0%B5%D0%BD%D0%BD%D1%8B%D0%B5%20%D0%B0%D0%B2%D1%82%D0%BE%D0%BC%D0%BE%D0%B1%D0%B8%D0%BB%D0%B8/%D0%92%D0%90%D0%97/%D0%92%D0%90%D0%97-2110-2112/re_lada_2110_11-04-08.pdf). Выбран двигатель ВАЗ-21124. |
| Toyota Camry XV70, 2,5 л, 6АТ | [Прайс-лист Toyota для России](https://www.toyota.ru/media-show-pdf/camry_pricelist.pdf?slug=f4gEv5__camry-pricelist.pdf). Время разгона для этой версии задано ориентировочно. |
| Škoda Octavia IV, 1,5 TSI, 6МТ | [Техническая спецификация Škoda](https://cdn.skoda-storyboard.com/2020/07/TD-OCTAVIA-petrol-en.pdf). Из заявленной минимальной массы вычтена масса водителя 75 кг. |
| Renault Duster I, 1,6 H4M, 4×4, 6МТ | [Прайс-лист Renault с техническими данными](https://cdn.group.renault.com/ren/ru/personal-cars/prices/2019/19_DUSTER-Pricelist-20191029.pdf.asset.pdf/de430739fb.pdf). |
| Daewoo Nexia N150, 1,5 SOHC, 5МТ | [Заводские данные UzDaewoo в таблице материалов запуска модели](https://www.zr.ru/archive/zr/2008/08/iagodka-opiat). Клиренс задан ориентировочно. |
| Renault Sandero II, 1,6 K7M, 5МТ | [Прайс-лист Renault с техническими данными](https://cdn.group.renault.com/ren/ru/pricelist-2021/01/sandero-2020.pdf.asset.pdf/4b56e9c054.pdf). |

Игровая физика использует параметры серийных машин и приближённую модель шин, двигателя и подвески. Паспортная динамика относится к условиям измерения производителем. Значения в игре зависят от покрытия, погоды и действий водителя. Машины рисуются сверху по упрощённым силуэтам.
