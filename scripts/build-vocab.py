#!/usr/bin/env python3
"""
生成「拾光 Pickday」端侧开放词表视觉识别资产：
  1. public/models/vision-encoder.onnx
     - 基于 Microsoft Research 开源的 MIT 协议模型 wkcn/TinyCLIP-ViT-40M-32-Text-19M-LAION400M
     - 仅导出视觉编码器 + 投影层 + L2 归一化，混合量化（Transformer 线性层 4-bit 对称块量化 + Patch Conv FP16）
     - 体积约 24 MB，兼容 onnxruntime-web/wasm 单线程无跨源隔离环境
  2. public/models/zh-vocab.bin
     - PKVC v1 二进制格式（Float16 紧凑存储），包含 680+ 日常中文手账物品概念及 10 种画面氛围的预计算多模板平均文本向量
  3. public/models/zh-vocab.json
     - 概念名、手账 24 分类映射、视觉预处理均值方差与校准温度元数据
"""

from __future__ import annotations

import argparse
import json
import os
import struct
import tempfile
from pathlib import Path
from typing import List, Tuple

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
import onnxruntime as ort
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer
import torch
from transformers import CLIPModel, CLIPTokenizer

MODEL_ID = "wkcn/TinyCLIP-ViT-40M-32-Text-19M-LAION400M"
MODEL_LICENSE = "MIT"
IMAGE_SIZE = 224
IMAGE_MEAN = [0.48145466, 0.4578275, 0.40821073]
IMAGE_STD = [0.26862954, 0.26130258, 0.27577711]

# 8 套贴近日常手机随手拍与手账贴纸的多视角英文提示模板，取均值消解单一句式偏置
PROMPT_TEMPLATES = [
    "a photo of {p}",
    "a close-up phone photo of {p}",
    "a daily life snapshot of {p}",
    "{p} on a table or desk",
    "a clear view of {p}",
    "an aesthetic journal photo of {p}",
]

# (中文展示名, Category, 英文视觉描述短语列表)
# 覆盖 680+ 高频中国日常手账事物：奶茶果茶、咖啡特调、中式粉面小吃、烘焙甜品、鲜花绿植、猫狗萌宠、手账文具、潮玩谷子、数码穿搭等
RAW_CONCEPTS: List[Tuple[str, str, List[str]]] = [
    # ==================== 1. 饮品 drink ====================
    ("珍珠奶茶", "drink", ["boba bubble milk tea with dark tapioca pearls in a plastic cup with wide straw", "iced brown sugar pearl milk tea drink"]),
    ("奶茶", "drink", ["a cup of creamy iced or hot milk tea in a takeaway cup with lid", "Chinese milk tea beverage in a paper or plastic cup"]),
    ("芋泥波波奶茶", "drink", ["taro milk tea drink with purple taro paste swirl in a cup", "pastel purple taro boba beverage"]),
    ("抹茶拿铁", "drink", ["iced green matcha milk latte layered in a clear glass or cup", "hot whisked green matcha latte with milk foam"]),
    ("杨枝甘露", "drink", ["mango pomelo sago yellow tropical sweet drink in a cup with mango chunks", "chilled mango coconut sago beverage"]),
    ("多肉葡萄", "drink", ["iced purple grape fruit tea slush drink with cheese foam top", "purple grape pulp iced tea in a clear cup"]),
    ("柠檬茶", "drink", ["iced hand-smashed lemon tea with fresh yellow and green lemon slices in a clear cup", "refreshing iced lemon black tea"]),
    ("水果茶", "drink", ["colorful iced fruit tea with orange, strawberry, passionfruit and lime slices in a tall cup", "fresh mixed fruit tea drink"]),
    ("百香果茶", "drink", ["iced passion fruit tea with black seeds and yellow pulp in a transparent cup"]),
    ("奶盖茶", "drink", ["iced tea topped with thick creamy white cheese milk foam cap in a clear cup"]),
    ("蜜桃乌龙茶", "drink", ["iced peach oolong tea with pink peach slices in a clear glass"]),
    ("绿茶", "drink", ["a clear glass or cup of pale green Chinese tea with tea leaves", "brewed hot green tea"]),
    ("红茶", "drink", ["a cup of amber brewed black tea", "clear glass of iced black tea"]),
    ("乌龙茶", "drink", ["Chinese oolong tea brewed in a teacup", "cold brew oolong tea bottle or glass"]),
    ("茉莉花茶", "drink", ["jasmine tea with floating white jasmine blossoms in a teacup"]),
    ("花草茶", "drink", ["herbal flower infusion tea with chamomile or rosebuds in a glass teapot or cup"]),
    ("酸梅汤", "drink", ["dark amber Chinese sour plum drink with ice cubes in a glass"]),
    ("可乐", "drink", ["dark fizzy cola soda with ice cubes in a glass or red cola can and bottle", "Coca-Cola or Pepsi drink"]),
    ("雪碧汽水", "drink", ["clear lemon-lime sparkling soda with bubbles in a green can, bottle or iced glass"]),
    ("橘子汽水", "drink", ["bright orange fizzy soda pop in a glass bottle or iced cup"]),
    ("气泡水", "drink", ["clear sparkling mineral water with rising carbonation bubbles and lime slice"]),
    ("运动饮料", "drink", ["isotonic sports electrolyte drink bottle in blue or translucent label"]),
    ("橙汁", "drink", ["a glass of freshly squeezed bright orange juice"]),
    ("西瓜汁", "drink", ["a glass or cup of red fresh watermelon juice with ice"]),
    ("苹果汁", "drink", ["clear golden apple juice in a glass"]),
    ("果蔬汁", "drink", ["healthy green kale cucumber vegetable fruit juice smoothie in a glass"]),
    ("椰子水", "drink", ["fresh young green or white coconut drink with a straw poked on top", "clear coconut water"]),
    ("椰汁", "drink", ["milky white coconut milk drink in a glass or can"]),
    ("豆浆", "drink", ["warm creamy pale-yellow soy milk in a Chinese breakfast bowl or cup"]),
    ("牛奶", "drink", ["a glass or carton of fresh white milk"]),
    ("草莓牛奶", "drink", ["pastel pink strawberry milk in a cute glass bottle or cup"]),
    ("酸奶", "drink", ["thick creamy white yogurt in a cup or small glass jar"]),
    ("奶昔", "drink", ["thick blended milkshake smoothie topped with whipped cream in a tall glass"]),
    ("牛油果奶昔", "drink", ["creamy pastel green avocado milkshake smoothie in a cup"]),
    ("养乐多", "drink", ["small probiotic yogurt drink plastic bottle with red foil cap"]),
    ("热可可", "drink", ["mug of rich hot chocolate cocoa topped with marshmallows or cocoa powder"]),
    ("啤酒", "drink", ["frothy golden beer with white foam head in a pint mug, glass or beer can"]),
    ("精酿啤酒", "drink", ["amber or dark craft IPA beer flight or pint glass in a pub"]),
    ("红酒", "drink", ["deep red wine poured in a stemmed crystal wine glass or wine bottle"]),
    ("白葡萄酒", "drink", ["pale golden white wine or champagne with bubbles in a flute glass"]),
    ("热红酒", "drink", ["spiced mulled red wine with cinnamon stick and orange slice in a mug"]),
    ("鸡尾酒", "drink", ["colorful mixed cocktail drink with garnish in a martini or rocks glass"]),
    ("莫吉托", "drink", ["mojito cocktail with fresh green mint leaves, lime wedges and crushed ice"]),
    ("梅酒", "drink", ["amber Japanese plum wine umeshu on the rocks with green plum in a glass"]),
    ("清酒", "drink", ["Japanese sake ceramic carafe flask and small sake cup"]),
    ("保温杯", "drink", ["insulated stainless steel thermos tumbler flask bottle"]),
    ("随行杯", "drink", ["reusable travel tumbler cup with straw and lid"]),
    ("玻璃杯", "drink", ["minimalist transparent drinking water glass cup"]),
    ("水杯", "drink", ["everyday drinking cup or plastic water bottle on a desk"]),
    ("茶壶", "drink", ["ceramic, clay Yixing or glass teapot for brewing tea"]),
    ("高脚杯", "drink", ["empty crystal stemmed wine goblet glass"]),

    # ==================== 2. 咖啡 coffee ====================
    ("冰美式", "coffee", ["iced Americano dark black coffee with ice cubes in a clear takeaway cup"]),
    ("热美式", "coffee", ["hot black Americano coffee with subtle crema in a ceramic cup"]),
    ("拿铁", "coffee", ["hot caffe latte with steamed milk rosetta or heart latte art in a wide cup"]),
    ("冰拿铁", "coffee", ["iced caffe latte with dark espresso pouring into cold white milk and ice in a clear glass"]),
    ("生椰拿铁", "coffee", ["layered iced coconut milk latte coffee in a takeaway cup"]),
    ("橙C美式", "coffee", ["layered iced orange juice espresso tonic coffee with orange slice garnish"]),
    ("卡布奇诺", "coffee", ["cappuccino coffee with thick airy milk foam dusted with cinnamon or cocoa"]),
    ("摩卡", "coffee", ["chocolate mocha coffee topped with whipped cream and chocolate drizzle"]),
    ("浓缩咖啡", "coffee", ["tiny demitasse cup of dark espresso shot with rich golden crema"]),
    ("脏咖啡", "coffee", ["dirty coffee in a small glass with hot espresso slowly sinking into cold milk"]),
    ("冷萃咖啡", "coffee", ["cold brew black coffee in a sleek glass bottle or over large ice cube"]),
    ("手冲咖啡", "coffee", ["pour-over dripper V60 brewing filter coffee into a glass server carafe"]),
    ("阿芙佳朵", "coffee", ["affogato vanilla ice cream scoop drowned in hot espresso shot in a glass"]),
    ("挂耳咖啡", "coffee", ["single-serve drip bag paper filter coffee hooked over a mug"]),
    ("咖啡", "coffee", ["takeaway paper coffee cup with plastic sip lid and cardboard sleeve"]),
    ("咖啡豆", "coffee", ["roasted brown whole coffee beans in a scoop, bag or bowl"]),
    ("马克杯", "coffee", ["cute ceramic coffee mug with handle on a desk"]),
    ("咖啡机", "coffee", ["home espresso machine with portafilter on a counter"]),
    ("摩卡壶", "coffee", ["octagonal aluminum stovetop moka pot espresso maker"]),
    ("手冲壶", "coffee", ["gooseneck pour-over coffee kettle"]),

    # ==================== 3. 美食 food ====================
    ("螺蛳粉", "food", ["Chinese Liuzhou luosifen rice noodles in red spicy broth with fried tofu skin, peanuts, bamboo shoots"]),
    ("酸辣粉", "food", ["bowl of spicy sour sweet potato glass noodles topped with peanuts, cilantro and chili oil"]),
    ("桂林米粉", "food", ["bowl of Chinese white round rice noodles mixian with sliced braised meat, peanuts and scallions"]),
    ("过桥米线", "food", ["Yunnan crossing-the-bridge rice noodles in a large hot broth bowl"]),
    ("炒河粉", "food", ["wok-fried wide flat rice noodles beef chow fun with dark soy glaze and bean sprouts"]),
    ("肠粉", "food", ["Cantonese steamed rice noodle rolls cheung fun drizzled with sweet soy sauce on a plate"]),
    ("凉皮", "food", ["cold skin noodles liangpi tossed with julienned cucumber, wheat gluten and red chili oil"]),
    ("热干面", "food", ["Wuhan hot dry noodles coated in thick brown sesame paste with chopped scallions"]),
    ("炸酱面", "food", ["noodles topped with dark savory minced pork soybean paste sauce and shredded cucumber"]),
    ("重庆小面", "food", ["bowl of spicy Chongqing wheat noodles in bright red chili Sichuan peppercorn broth"]),
    ("牛肉面", "food", ["steaming bowl of Chinese braised beef noodle soup with bok choy and cilantro"]),
    ("兰州拉面", "food", ["clear broth hand-pulled Lanzhou beef noodles with white radish slices, chili oil and green garlic"]),
    ("日式拉面", "food", ["bowl of Japanese tonkotsu ramen noodles with chashu pork, soft-boiled egg, nori seaweed"]),
    ("乌冬面", "food", ["thick white Japanese udon noodles in clear dashi broth with tempura or scallions"]),
    ("荞麦面", "food", ["buckwheat soba noodles served chilled on a bamboo tray or in soup"]),
    ("冷面", "food", ["Korean chilled cold noodles naengmyeon in icy broth with cucumber, pear and half boiled egg"]),
    ("葱油拌面", "food", ["Shanghai scallion oil tossed noodles with crispy dark fried green onions"]),
    ("油泼面", "food", ["wide hand-pulled biangbiang belt noodles topped with garlic and sizzling chili flakes"]),
    ("云吞面", "food", ["Cantonese wonton egg noodle soup with shrimp wontons"]),
    ("方便面", "food", ["cooked instant curly ramen noodles in a cup noodle or pot with egg and sausage"]),
    ("火鸡面", "food", ["spicy Korean buldak stir-fried red glossy instant noodles topped with sesame and seaweed"]),
    ("意面", "food", ["plate of Italian spaghetti pasta with tomato bolognese or creamy carbonara sauce"]),
    ("通心粉", "food", ["baked macaroni pasta with melted cheese"]),
    ("鸭血粉丝汤", "food", ["bowl of vermicelli soup with duck blood curds, fried tofu puffs and cilantro"]),
    ("饺子", "food", ["plate of Chinese boiled white crescent pork dumplings jiaozi with dipping vinegar"]),
    ("煎饺", "food", ["crispy golden pan-fried potstickers gyoza dumplings arranged on a plate"]),
    ("虾饺", "food", ["translucent Cantonese steamed shrimp dumplings har gow in a bamboo dim sum basket"]),
    ("小笼包", "food", ["steamed pleated soup dumplings xiaolongbao sitting in a round bamboo steamer"]),
    ("生煎包", "food", ["Shanghai pan-fried soup buns sprinkled with black sesame seeds and chopped scallions"]),
    ("包子", "food", ["fluffy white Chinese steamed buns baozi"]),
    ("奶黄包", "food", ["steamed custard lava buns or char siu BBQ pork buns"]),
    ("馒头", "food", ["plain fluffy steamed white mantou bread buns or twisted flower rolls"]),
    ("烧麦", "food", ["open-topped steamed shumai dumplings filled with glutinous rice or pork and shrimp"]),
    ("馄饨", "food", ["delicate thin-skinned small wontons floating in clear soup with seaweed and dried shrimp"]),
    ("红油抄手", "food", ["folded Sichuan wontons swimming in fragrant red chili oil sauce with scallions"]),
    ("油条", "food", ["golden crispy Chinese deep-fried dough sticks crullers youtiao"]),
    ("豆腐脑", "food", ["silky soft savory tofu pudding bowl topped with dark gravy, mushrooms and cilantro"]),
    ("煎饼果子", "food", ["Chinese street crepe jianbing folded with egg, crispy cracker, sweet bean sauce and scallions"]),
    ("手抓饼", "food", ["flaky layered pan-fried flatbread pancake stuffed with egg, lettuce and ham"]),
    ("肉夹馍", "food", ["Chinese crispy baked flatbread bun stuffed with chopped braised pork belly roujiamo"]),
    ("春卷", "food", ["crispy golden deep-fried spring rolls on a plate"]),
    ("饭团", "food", ["triangular Japanese rice ball onigiri wrapped in crisp black nori seaweed"]),
    ("紫菜包饭", "food", ["sliced Korean kimbap seaweed rice rolls showing colorful carrot, egg, spinach and ham"]),
    ("寿司", "food", ["assorted Japanese nigiri and maki sushi platter with salmon, tuna and shrimp"]),
    ("三文鱼刺身", "food", ["fresh sliced orange salmon sashimi with white marbling over ice with wasabi"]),
    ("鳗鱼饭", "food", ["grilled glazed kabayaki eel fillets over steamed rice unadon in a lacquer box"]),
    ("猪排饭", "food", ["crispy breaded tonkatsu pork cutlet sliced over rice with shredded cabbage"]),
    ("肥牛饭", "food", ["Japanese gyudon thinly sliced simmered beef and onions over a bowl of rice"]),
    ("咖喱饭", "food", ["plate of rich brown golden curry sauce with potatoes and carrots next to white rice"]),
    ("蛋包饭", "food", ["Japanese omurice fluffy yellow omelet draped over fried rice with ketchup drizzle"]),
    ("煲仔饭", "food", ["Cantonese claypot rice topped with cured Chinese sausage lap cheong and bok choy"]),
    ("卤肉饭", "food", ["Taiwanese braised minced pork belly over steamed rice with braised egg"]),
    ("烧腊饭", "food", ["Cantonese roast goose, char siu BBQ pork or soy sauce chicken over rice"]),
    ("石锅拌饭", "food", ["Korean bibimbap rice bowl arranged with colorful sautéed vegetables, beef and sunny-side egg"]),
    ("蛋炒饭", "food", ["golden wok-fried egg fried rice with diced ham, corn, peas and green onions"]),
    ("便当", "food", ["compartmentalized lunch box bento packed with rice, meat and vegetable side dishes"]),
    ("轻食沙拉", "food", ["healthy mixed green salad bowl with grilled chicken breast, cherry tomatoes, corn and boiled egg"]),
    ("波奇饭", "food", ["Hawaiian poke bowl with cubed raw salmon, avocado, edamame, corn and seaweed"]),
    ("白米饭", "food", ["bowl of fluffy steamed white rice"]),
    ("皮蛋瘦肉粥", "food", ["warm savory Chinese rice congee porridge bowl with shredded pork, century egg and scallions"]),
    ("粽子", "food", ["pyramid-shaped sticky rice dumpling zongzi wrapped in green bamboo leaves"]),
    ("辣炒年糕", "food", ["chewy cylindrical Korean rice cakes tteokbokki simmered in bright red spicy gochujang sauce"]),
    ("火锅", "food", ["bubbling Chinese hotpot pot with dual鸳鸯 spicy red and clear soup surrounded by sliced meat"]),
    ("潮汕牛肉火锅", "food", ["plates of freshly hand-sliced red beef arranged around a clear broth hotpot"]),
    ("寿喜锅", "food", ["Japanese sukiyaki hotpot cast-iron pan crowded with marbled beef, tofu, enoki mushrooms and cabbage"]),
    ("关东煮", "food", ["Japanese oden simmered fish cakes, daikon radish, konjac and boiled egg in dashi soup"]),
    ("麻辣烫", "food", ["large bowl of Chinese malatang medley of vegetables, meatballs, lotus root and noodles in milky spicy soup"]),
    ("麻辣香锅", "food", ["dry-wok stir-fried spicy mala xiangguo bowl loaded with shrimp, lotus root, spam, chili peppers and sesame"]),
    ("钵钵鸡", "food", ["bamboo skewers of chicken, broccoli and lotus root soaked in cold red chili sesame oil bowl"]),
    ("炸串", "food", ["crispy street-food fried skewers brushed with spicy cumin chili sauce"]),
    ("烤串", "food", ["charcoal-grilled lamb and beef BBQ skewers dusted with cumin and chili powder"]),
    ("烤肉", "food", ["marinated beef belly and pork belly slices sizzling on a tabletop Korean or Japanese BBQ grill"]),
    ("烤鱼", "food", ["whole butterflied grilled fish simmering in a rectangular metal tray with red chilies, tofu and cilantro"]),
    ("酸菜鱼", "food", ["poached white fish fillets with pickled mustard greens and dried chilies in golden sour soup"]),
    ("水煮肉片", "food", ["Sichuan poached sliced beef or毛血旺 in sizzling chili oil topped with dried red peppers"]),
    ("小龙虾", "food", ["bright red spicy braised crawfish crayfish piled in a dish"]),
    ("大闸蟹", "food", ["steamed orange hairy crabs or sea crabs on a plate"]),
    ("大龙虾", "food", ["cooked red lobster seafood dish"]),
    ("烤生蚝", "food", ["grilled oysters on the half shell topped with minced garlic, vermicelli and scallions"]),
    ("花甲", "food", ["stir-fried spicy clams in shells with garlic and chili"]),
    ("章鱼小丸子", "food", ["round golden Japanese takoyaki octopus balls drizzled with mayo, takoyaki sauce and bonito flakes"]),
    ("臭豆腐", "food", ["crispy dark Changsha fried stinky tofu squares topped with chili garlic sauce and cilantro"]),
    ("狼牙土豆", "food", ["crinkle-cut wavy spicy fried potato sticks tossed with scallions and cilantro"]),
    ("烤肠", "food", ["juicy grilled Taiwanese pork sausage or crispy starch sausage on a wooden stick"]),
    ("炸鸡", "food", ["crispy golden fried chicken drumsticks and wings in a basket or box"]),
    ("烤鸡翅", "food", ["glazed roasted chicken wings"]),
    ("鸡块", "food", ["golden crispy chicken nuggets with dipping sauce"]),
    ("汉堡", "food", ["juicy beef or chicken burger sandwich with melted cheese, lettuce, tomato in a sesame bun"]),
    ("热狗", "food", ["hot dog sausage in a long soft bun topped with mustard and ketchup"]),
    ("薯条", "food", ["crispy golden french fries in a carton or basket with ketchup"]),
    ("披萨", "food", ["baked round pizza or triangular pizza slice with melted mozzarella cheese and pepperoni"]),
    ("三明治", "food", ["layered club sandwich cut diagonally showing egg, ham, cheese, tomato and lettuce"]),
    ("贝果", "food", ["round baked bagel bread ring spread with cream cheese or salmon"]),
    ("法棍", "food", ["crusty long golden French baguette bread loaf"]),
    ("碱水结", "food", ["shiny dark brown German lye pretzel bread knot sprinkled with coarse salt"]),
    ("吐司", "food", ["thick slice of toasted square bread toast with butter or jam"]),
    ("面包", "food", ["freshly baked artisan bread loaf or soft bakery bun"]),
    ("卷饼", "food", ["tortilla wrap burrito or taco stuffed with meat and vegetables"]),
    ("牛排", "food", ["seared medium-rare ribeye or sirloin beef steak on a plate with rosemary and garlic"]),
    ("红烧肉", "food", ["glossy caramelized Chinese braised pork belly cubes in rich dark soy glaze"]),
    ("糖醋排骨", "food", ["glossy sweet and sour pork ribs sprinkled with white sesame seeds"]),
    ("锅包肉", "food", ["crispy golden sweet-and-sour fried pork slices"]),
    ("小炒肉", "food", ["Hunan stir-fried pork belly slices with green chili peppers and garlic"]),
    ("宫保鸡丁", "food", ["diced chicken stir-fried with roasted peanuts, scallions and dried red chilies"]),
    ("麻婆豆腐", "food", ["diced soft white tofu in glossy spicy red Sichuan minced meat sauce"]),
    ("番茄炒蛋", "food", ["home-style Chinese scrambled eggs stir-fried with juicy red tomatoes"]),
    ("烤鸭", "food", ["sliced crispy-skin Peking roast duck with pancakes and sweet bean sauce"]),
    ("白切鸡", "food", ["Cantonese poached yellow-skin chicken chopped on a plate with ginger scallion dip"]),
    ("柠檬鸡爪", "food", ["marinated boneless chicken feet tossed with lemon slices, chili and cilantro"]),
    ("卤味", "food", ["braised spiced duck neck, wings, lotus root and tofu snacks"]),
    ("排骨汤", "food", ["clear comforting Chinese pork rib soup with corn, carrot or winter melon in a bowl"]),
    ("奶油蘑菇汤", "food", ["creamy western mushroom or pumpkin soup in a white soup plate"]),
    ("茶叶蛋", "food", ["marbled brown Chinese tea eggs steeped in soy spice broth"]),
    ("煎蛋", "food", ["sunny-side up fried egg with bright yellow yolk"]),
    ("烤红薯", "food", ["roasted sweet potato broken open showing steaming golden orange flesh"]),
    ("玉米", "food", ["cooked yellow sweet corn on the cob"]),
    ("牛油果酱", "food", ["green guacamole avocado dip or avocado toast"]),
    ("西兰花", "food", ["cooked green broccoli florets dish"]),
    ("南瓜", "food", ["orange pumpkin squash"]),

    # ==================== 4. 甜点 dessert ====================
    ("蛋挞", "dessert", ["Portuguese egg tarts with caramelized blistered custard top in flaky puff pastry cups"]),
    ("可颂", "dessert", ["flaky golden crescent butter croissant pastry"]),
    ("菠萝包", "dessert", ["Hong Kong pineapple bun bolo bao with golden cracked cookie crust and slab of cold butter"]),
    ("肉松小贝", "dessert", ["round mini cake coated thickly in golden savory pork floss"]),
    ("泡芙", "dessert", ["choux cream puff pastry filled with vanilla whipped cream dusted with powdered sugar"]),
    ("舒芙蕾", "dessert", ["tall jiggly fluffy Japanese souffle pancakes with cream and berries"]),
    ("华夫饼", "dessert", ["grid-patterned golden Belgian waffle topped with syrup, fruit or ice cream"]),
    ("铜锣烧", "dessert", ["Japanese dorayaki two round castella pancakes sandwiching sweet red bean paste"]),
    ("草莓大福", "dessert", ["soft white chewy Japanese mochi daifuku cut open showing a whole red strawberry and bean paste"]),
    ("麻薯", "dessert", ["baked chewy sesame mochi buns or soft milk mochi"]),
    ("青团", "dessert", ["shiny jade-green mugwort glutinous rice balls qingtuan"]),
    ("绿豆糕", "dessert", ["stamped square pale-yellow mung bean cake traditional Chinese pastry"]),
    ("芋圆", "dessert", ["colorful chewy taro balls and sweet potato balls in sweet dessert soup"]),
    ("双皮奶", "dessert", ["smooth white Cantonese steamed milk pudding in a small ceramic bowl"]),
    ("焦糖布丁", "dessert", ["caramel custard pudding flan or creme brulee with glossy amber caramel top"]),
    ("果冻", "dessert", ["translucent wobbly fruit jelly dessert"]),
    ("提拉米苏", "dessert", ["Italian tiramisu layered mascarpone coffee dessert dusted heavily with dark cocoa powder"]),
    ("芝士蛋糕", "dessert", ["creamy New York cheesecake slice"]),
    ("巴斯克蛋糕", "dessert", ["Basque burnt cheesecake with caramelized dark brown top and creamy center"]),
    ("草莓蛋糕", "dessert", ["fluffy white whipped cream sponge shortcake topped with fresh red strawberries"]),
    ("生日蛋糕", "dessert", ["whole decorated celebration birthday cake with frosting and candles"]),
    ("巧克力蛋糕", "dessert", ["rich dark chocolate layer cake slice or chocolate lava cake"]),
    ("抹茶蛋糕", "dessert", ["green matcha sponge cake or matcha mille crepe cake slice"]),
    ("千层蛋糕", "dessert", ["mille crepe cake slice showing dozens of thin crepe and cream layers"]),
    ("瑞士卷", "dessert", ["spiral rolled sponge Swiss roll cake filled with fresh cream"]),
    ("纸杯蛋糕", "dessert", ["frosted cupcake with swirled buttercream in a fluted paper liner"]),
    ("马卡龙", "dessert", ["pastel colorful French macarons sandwich cookies"]),
    ("可露丽", "dessert", ["caramelized fluted dark-crust French canele pastry"]),
    ("司康", "dessert", ["baked English scone biscuit served with jam and clotted cream"]),
    ("曲奇", "dessert", ["piped swirl butter cookies or chocolate chip cookies"]),
    ("蝴蝶酥", "dessert", ["caramelized heart-shaped flaky palmier puff pastry cookie"]),
    ("拿破仑", "dessert", ["layered flaky puff pastry mille-feuille Napoleon dessert with pastry cream"]),
    ("布朗尼", "dessert", ["fudgy square chocolate brownie dessert"]),
    ("巧克力", "dessert", ["chocolate bar squares, bonbons or nama chocolate cubes dusted with cocoa"]),
    ("甜甜圈", "dessert", ["ring donut glazed with pink, chocolate frosting or colorful sprinkles"]),
    ("芒果班戟", "dessert", ["yellow thin crepe pillow folded around whipped cream and fresh mango"]),
    ("冰淇淋", "dessert", ["scoops of gelato or soft-serve ice cream swirl in a waffle cone or cup"]),
    ("圣代", "dessert", ["ice cream sundae parfait in a tall glass with chocolate sauce and cherry"]),
    ("冰棍", "dessert", ["frozen fruit popsicle or chocolate-coated ice cream bar on a wooden stick"]),
    ("刨冰", "dessert", ["fluffy shaved ice bingsu mountain topped with mango, strawberry or condensed milk"]),
    ("冰粉", "dessert", ["Sichuan clear ice jelly bowl topped with brown sugar syrup, raisins, peanuts and hawthorn"]),
    ("糖葫芦", "dessert", ["candied red hawthorn berries or strawberries skewered on a bamboo stick coated in glossy sugar glaze"]),
    ("棉花糖", "dessert", ["fluffy pastel spun cotton candy cloud or soft marshmallows"]),
    ("糖果", "dessert", ["colorful hard candies, gummies or lollipop"]),
    ("汤圆", "dessert", ["round white glutinous rice balls tangyuan floating in sweet soup"]),
    ("月饼", "dessert", ["golden baked ornate stamped Chinese mooncake"]),
    ("蛋黄酥", "dessert", ["round flaky domed Chinese pastry topped with black sesame seeds"]),
    ("酸奶碗", "dessert", ["thick Greek yogurt bowl topped with granola, blueberries, banana and nuts"]),

    # ==================== 5. 蔬果 fruit ====================
    ("草莓", "fruit", ["fresh ripe bright red strawberries with green leafy caps"]),
    ("蓝莓", "fruit", ["plump dark blue blueberries with dusty bloom"]),
    ("车厘子", "fruit", ["glossy deep-red dark sweet cherries with stems"]),
    ("葡萄", "fruit", ["bunch of purple or jade-green shine muscat grapes"]),
    ("西瓜", "fruit", ["juicy red watermelon wedges or half watermelon"]),
    ("哈密瓜", "fruit", ["sliced cantaloupe or green honeydew melon"]),
    ("芒果", "fruit", ["ripe yellow mango or diced golden mango cubes"]),
    ("菠萝", "fruit", ["fresh pineapple or peeled golden pineapple chunks"]),
    ("香蕉", "fruit", ["bunch of yellow ripe bananas"]),
    ("苹果", "fruit", ["crisp red apple"]),
    ("青苹果", "fruit", ["crisp bright green granny smith apple"]),
    ("梨", "fruit", ["Asian yellow round pear or green pear"]),
    ("水蜜桃", "fruit", ["blushing pink fuzzy ripe peach"]),
    ("荔枝", "fruit", ["bumpy red-shelled lychee fruit peeled showing translucent white flesh"]),
    ("山竹", "fruit", ["dark purple mangosteen fruit opened showing snow-white segments"]),
    ("榴莲", "fruit", ["spiky durian shell opened with creamy golden-yellow durian pods"]),
    ("火龙果", "fruit", ["pink-skinned dragon fruit pitaya with speckled flesh"]),
    ("猕猴桃", "fruit", ["sliced green or golden kiwifruit"]),
    ("橙子", "fruit", ["bright orange navel oranges whole or sliced"]),
    ("砂糖橘", "fruit", ["small easy-peel bright orange mandarins tangerines"]),
    ("柚子", "fruit", ["large pomelo or pink grapefruit segments"]),
    ("柠檬", "fruit", ["bright yellow fresh lemons"]),
    ("石榴", "fruit", ["split red pomegranate showing jewel-like ruby seeds"]),
    ("无花果", "fruit", ["fresh figs cut in half showing pink seed interior"]),
    ("柿子", "fruit", ["round bright orange persimmon fruit"]),
    ("杨梅", "fruit", ["deep crimson bumpy Chinese bayberries yangmei in a basket"]),
    ("牛油果", "fruit", ["halved green avocado with round brown pit"]),
    ("圣女果", "fruit", ["small glossy red cherry tomatoes"]),
    ("糖炒栗子", "fruit", ["shiny roasted brown chestnuts with cracked shells"]),
    ("水果拼盘", "fruit", ["colorful mixed cut fresh fruit platter in a bowl or box"]),

    # ==================== 6. 猫咪 cat ====================
    ("橘猫", "cat", ["chubby ginger orange tabby domestic cat"]),
    ("狸花猫", "cat", ["brown and black striped Chinese Li Hua mackerel tabby cat"]),
    ("三花猫", "cat", ["calico cat with white, orange and black patches"]),
    ("奶牛猫", "cat", ["black and white bicolor tuxedo domestic cat"]),
    ("黑猫", "cat", ["sleek solid black cat with bright yellow or green eyes"]),
    ("白猫", "cat", ["fluffy pure white domestic cat"]),
    ("蓝猫", "cat", ["chubby plush blue-gray British Shorthair cat with copper eyes"]),
    ("布偶猫", "cat", ["fluffy long-haired Ragdoll cat with blue eyes"]),
    ("暹罗猫", "cat", ["cream-colored Siamese cat with dark seal point face and ears"]),
    ("波斯猫", "cat", ["fluffy flat-faced Persian or Exotic Shorthair cat"]),
    ("金渐层", "cat", ["golden shaded British Shorthair cat with round face and green eyes"]),
    ("猫咪", "cat", ["cute domestic pet cat curled up, sleeping or looking at camera"]),

    # ==================== 7. 狗狗 dog ====================
    ("柴犬", "dog", ["smiling red-tan Shiba Inu dog with pointy ears and curled tail"]),
    ("柯基", "dog", ["short-legged Pembroke Welsh Corgi dog with big ears"]),
    ("金毛", "dog", ["friendly Golden Retriever dog with soft golden coat"]),
    ("拉布拉多", "dog", ["yellow, black or chocolate Labrador Retriever dog"]),
    ("边牧", "dog", ["intelligent black and white Border Collie dog"]),
    ("萨摩耶", "dog", ["fluffy pure white smiling Samoyed dog"]),
    ("哈士奇", "dog", ["Siberian Husky or Alaskan Malamute dog with wolf-like markings"]),
    ("泰迪", "dog", ["curly reddish-brown toy poodle dog"]),
    ("比熊", "dog", ["fluffy round-headed white Bichon Frise dog"]),
    ("博美", "dog", ["tiny fluffy Pomeranian dog"]),
    ("雪纳瑞", "dog", ["gray salt-and-pepper Miniature Schnauzer dog with eyebrows and beard"]),
    ("法斗", "dog", ["compact bat-eared French Bulldog or Pug"]),
    ("西高地", "dog", ["small white West Highland White Terrier dog"]),
    ("比格犬", "dog", ["tricolor floppy-eared Beagle hound dog"]),
    ("腊肠犬", "dog", ["long-bodied short-legged Dachshund sausage dog"]),
    ("狗狗", "dog", ["cute domestic pet puppy dog"]),

    # ==================== 8. 小动物 animal ====================
    ("兔子", "animal", ["cute fluffy white or brown pet rabbit bunny"]),
    ("仓鼠", "animal", ["tiny chubby golden or dwarf hamster holding food"]),
    ("豚鼠", "animal", ["furry guinea pig or chinchilla"]),
    ("卡皮巴拉", "animal", ["calm brown capybara rodent"]),
    ("松鼠", "animal", ["bushy-tailed squirrel holding a nut"]),
    ("刺猬", "animal", ["small cute spiky hedgehog"]),
    ("鹦鹉", "animal", ["colorful parakeet, cockatiel or parrot perched"]),
    ("小鸟", "animal", ["small songbird sparrow or pigeon outdoors"]),
    ("鸭子", "animal", ["white call duck or yellow duckling"]),
    ("黑天鹅", "animal", ["graceful white or black swan swimming on water"]),
    ("火烈鸟", "animal", ["pink flamingo standing in shallow water"]),
    ("企鹅", "animal", ["black and white penguin"]),
    ("金鱼", "animal", ["orange goldfish or colorful koi carp swimming in water"]),
    ("水母", "animal", ["glowing translucent jellyfish floating in blue aquarium tank"]),
    ("乌龟", "animal", ["small pet turtle or tortoise"]),
    ("蝴蝶", "animal", ["colorful butterfly resting on a leaf or flower"]),
    ("蜜蜂", "animal", ["fuzzy honeybee or red ladybug on a plant"]),
    ("大熊猫", "animal", ["giant black and white panda bear eating bamboo"]),
    ("小熊猫", "animal", ["rusty-red furry red panda with ringed tail"]),
    ("羊驼", "animal", ["fluffy alpaca or spotted deer at a park"]),

    # ==================== 9. 花草绿植 plant ====================
    ("玫瑰", "plant", ["blooming red, pink or white rose flowers"]),
    ("向日葵", "plant", ["bright yellow sunflower blooming with dark center"]),
    ("郁金香", "plant", ["cup-shaped colorful tulip flowers"]),
    ("绣球花", "plant", ["round cluster of blue, pink or purple hydrangea blossoms"]),
    ("小雏菊", "plant", ["white chamomile daisies with yellow centers"]),
    ("樱花", "plant", ["delicate pale pink cherry blossoms blooming on tree branches"]),
    ("桂花", "plant", ["tiny fragrant yellow-orange osmanthus flowers among green leaves"]),
    ("康乃馨", "plant", ["ruffled pink or red carnation flowers"]),
    ("牡丹", "plant", ["lush multi-petaled peony blossom"]),
    ("百合", "plant", ["large fragrant white or pink lily flowers"]),
    ("兰花", "plant", ["graceful phalaenopsis moth orchid blossoms"]),
    ("荷花", "plant", ["pink lotus flower or water lily blooming above green lotus pads"]),
    ("茉莉花", "plant", ["small pure white jasmine or gardenia flower"]),
    ("满天星", "plant", ["delicate cloud-like clusters of tiny white baby's breath gypsophila"]),
    ("薰衣草", "plant", ["purple lavender flower spikes"]),
    ("洋桔梗", "plant", ["soft ruffled pastel lisianthus eustoma flowers"]),
    ("油菜花", "plant", ["bright yellow rapeseed canola blossoms"]),
    ("鲜花花束", "plant", ["wrapped florist bouquet of mixed fresh cut flowers"]),
    ("干花", "plant", ["dried flower bouquet with preserved eucalyptus and cotton stems"]),
    ("多肉", "plant", ["chubby rosette succulent plants in a small ceramic pot"]),
    ("仙人掌", "plant", ["potted green cactus with spines"]),
    ("盆栽", "plant", ["indoor leafy green houseplant in a pot"]),
    ("龟背竹", "plant", ["tropical monstera deliciosa split-leaf plant or pothos vine"]),
    ("四叶草", "plant", ["green clover leaves on grass"]),
    ("银杏叶", "plant", ["golden yellow fan-shaped autumn ginkgo leaf"]),
    ("枫叶", "plant", ["red autumn maple leaf or fallen leaves"]),
    ("松果", "plant", ["woody brown pine cone or acorn"]),
    ("蘑菇", "plant", ["wild mushroom toadstool growing in nature"]),
    ("花瓶", "plant", ["empty decorative glass or ceramic flower vase"]),

    # ==================== 10. 手账文具 stationery ====================
    ("手账本", "stationery", ["open decorated bullet journal notebook page with stickers, washi tape and handwriting"]),
    ("笔记本", "stationery", ["hardcover or spiral paper notebook diary planner on a desk"]),
    ("速写本", "stationery", ["open sketchbook with pencil or watercolor drawing"]),
    ("钢笔", "stationery", ["metallic nib fountain pen"]),
    ("中性笔", "stationery", ["gel ink pen or ballpoint pen"]),
    ("彩铅", "stationery", ["set of colorful wooden colored pencils or markers"]),
    ("荧光笔", "stationery", ["pastel highlighter markers"]),
    ("画笔", "stationery", ["artist paintbrushes"]),
    ("便签", "stationery", ["pastel sticky notes pad or memo sheet"]),
    ("明信片", "stationery", ["printed illustrated postcard or greeting card"]),
    ("信封", "stationery", ["paper envelope with wax seal or postage stamp"]),
    ("墨水", "stationery", ["small glass bottle of fountain pen ink"]),
    ("和纸胶带", "stationery", ["rolls of decorative patterned Japanese washi masking tape"]),
    ("贴纸", "stationery", ["sheet of die-cut cute decorative journal stickers"]),
    ("印章", "stationery", ["wooden rubber stamp or brass wax seal stamp"]),
    ("笔袋", "stationery", ["zippered fabric pencil case pouch or desk pen holder cup"]),
    ("橡皮", "stationery", ["rubber eraser or correction tape"]),
    ("尺子", "stationery", ["ruler, scissors or utility craft knife"]),
    ("书签", "stationery", ["decorative bookmark ribbon or clip"]),
    ("拼图", "stationery", ["interlocking cardboard jigsaw puzzle pieces"]),
    ("水彩颜料", "stationery", ["watercolor paint pan palette box"]),

    # ==================== 11. 阅读 book ====================
    ("书", "book", ["printed paperback or hardcover book lying on a table"]),
    ("漫画", "book", ["printed manga comic book volume with illustrated cover"]),
    ("绘本", "book", ["illustrated picture book or artbook"]),
    ("杂志", "book", ["glossy magazine issue"]),
    ("台历", "book", ["desk flip calendar or tear-off daily calendar page"]),
    ("书店", "book", ["aisle of wooden bookshelves packed with books in a bookstore or library"]),

    # ==================== 12. 潮玩谷子玩具 toy ====================
    ("毛绒玩偶", "toy", ["soft cute stuffed plush toy doll"]),
    ("小熊玩偶", "toy", ["fuzzy brown teddy bear plush"]),
    ("兔子玩偶", "toy", ["floppy-eared Jellycat style bunny plush toy"]),
    ("盲盒公仔", "toy", ["cute stylized vinyl designer art toy blind box figure like Pop Mart"]),
    ("拉布布", "toy", ["fuzzy monster elf plush keychain figure with pointy ears and toothy grin"]),
    ("手办", "toy", ["detailed anime PVC character figure or chibi Nendoroid figurine"]),
    ("棉花娃娃", "toy", ["20cm cute plush anime cotton doll dressed in miniature clothes"]),
    ("吧唧徽章", "toy", ["round metallic anime character pinback tin badge button"]),
    ("亚克力立牌", "toy", ["clear die-cut printed anime character acrylic standee on base"]),
    ("小卡", "toy", ["collectible K-pop idol or anime photocard in decorated toploader sleeve"]),
    ("流沙麻将", "toy", ["thick glittering liquid quicksand acrylic block anime merch"]),
    ("扭蛋", "toy", ["plastic capsule gashapon miniature toy"]),
    ("乐高积木", "toy", ["colorful interlocked plastic LEGO brick model"]),
    ("高达模型", "toy", ["assembled plastic mecha robot gunpla model kit"]),
    ("钥匙扣", "toy", ["cute keychain charm pendant or decorative fridge magnet"]),
    ("捏捏乐", "toy", ["soft translucent squishy stress-relief toy"]),
    ("魔方", "toy", ["3x3 colorful Rubik's cube puzzle"]),
    ("桌游卡牌", "toy", ["trading cards or board game components on table"]),
    ("气球", "toy", ["colorful floating helium balloons"]),
    ("旋转木马", "toy", ["illuminated amusement park carousel merry-go-round"]),
    ("烟花", "toy", ["glowing handheld sparkler wand or fireworks at night"]),

    # ==================== 13. 数码 digital ====================
    ("手机", "digital", ["modern smartphone screen or back with camera lenses"]),
    ("平板电脑", "digital", ["iPad tablet computer with stylus pen"]),
    ("笔记本电脑", "digital", ["open laptop computer MacBook on a desk"]),
    ("显示器", "digital", ["desktop computer monitor screen"]),
    ("电纸书", "digital", ["matte e-ink Kindle e-reader screen displaying book text"]),
    ("掌机", "digital", ["Nintendo Switch handheld gaming console with joy-con controllers"]),
    ("智能手表", "digital", ["smartwatch with digital watch face"]),
    ("蓝牙耳机", "digital", ["white wireless bluetooth earbuds AirPods and compact charging case"]),
    ("头戴式耳机", "digital", ["over-ear wireless headphones"]),
    ("蓝牙音箱", "digital", ["portable bluetooth speaker"]),
    ("相机", "digital", ["mirrorless digital camera or retro silver-and-black camera body with lens"]),
    ("拍立得", "digital", ["instant film Polaroid Instax camera or white-bordered instant photo print"]),
    ("胶卷", "digital", ["35mm photographic film canister roll"]),
    ("机械键盘", "digital", ["custom mechanical computer keyboard with colorful keycaps"]),
    ("鼠标", "digital", ["wireless ergonomic computer mouse"]),
    ("游戏手柄", "digital", ["wireless video game controller gamepad"]),
    ("充电宝", "digital", ["portable power bank battery charger with cable"]),
    ("手机壳", "digital", ["decorative protective smartphone case"]),
    ("随身听", "digital", ["retro cassette tape player Walkman, vinyl turntable or CD player"]),
    ("投影仪", "digital", ["home projector casting movie onto wall"]),

    # ==================== 14. 穿搭 clothing ====================
    ("T恤", "clothing", ["cotton graphic or plain T-shirt top"]),
    ("卫衣", "clothing", ["casual pullover hoodie sweatshirt"]),
    ("衬衫", "clothing", ["button-up collared shirt"]),
    ("毛衣", "clothing", ["cozy knitted wool sweater or cardigan"]),
    ("外套", "clothing", ["trench coat, denim jacket or windbreaker"]),
    ("羽绒服", "clothing", ["quilted winter puffer down jacket"]),
    ("连衣裙", "clothing", ["one-piece dress or floral sundress"]),
    ("汉服", "clothing", ["traditional flowing Chinese Hanfu or qipao dress"]),
    ("睡衣", "clothing", ["soft loungewear pajama set"]),
    ("牛仔裤", "clothing", ["blue denim jeans pants"]),
    ("半身裙", "clothing", ["pleated skirt"]),
    ("运动鞋", "clothing", ["athletic running sneakers shoes"]),
    ("帆布鞋", "clothing", ["casual canvas lace-up sneakers"]),
    ("乐福鞋", "clothing", ["leather loafers or Mary Jane shoes"]),
    ("靴子", "clothing", ["leather ankle boots or winter snow boots"]),
    ("拖鞋", "clothing", ["casual clogs, sandals or slippers"]),
    ("袜子", "clothing", ["pair of patterned knit socks"]),
    ("围巾", "clothing", ["soft knitted winter scarf"]),
    ("棒球帽", "clothing", ["curved-brim baseball cap"]),
    ("草帽", "clothing", ["woven straw sun hat, bucket hat or beret"]),
    ("墨镜", "clothing", ["sunglasses or eyeglasses frames"]),
    ("项链", "clothing", ["pendant necklace, bracelet or ring jewelry"]),
    ("发夹", "clothing", ["hair claw clip or fabric scrunchie"]),
    ("手表", "clothing", ["classic analog wristwatch with strap"]),
    ("手提包", "clothing", ["leather handbag, crossbody bag or purse"]),
    ("双肩包", "clothing", ["backpack"]),
    ("帆布包", "clothing", ["cotton canvas tote bag"]),
    ("钱包", "clothing", ["compact leather wallet or cardholder"]),
    ("雨伞", "clothing", ["folded or open umbrella"]),

    # ==================== 15. 美妆 beauty ====================
    ("美甲", "beauty", ["close-up of manicured fingernails with glossy nail art polish designs"]),
    ("指甲油", "beauty", ["small glass bottle of colored nail polish"]),
    ("口红", "beauty", ["lipstick tube or liquid lip gloss"]),
    ("润唇膏", "beauty", ["lip balm stick"]),
    ("香水", "beauty", ["elegant glass perfume fragrance spray bottle"]),
    ("气垫粉饼", "beauty", ["round cushion foundation compact or pressed powder case"]),
    ("粉底液", "beauty", ["liquid foundation bottle"]),
    ("眼影盘", "beauty", ["multicolor eyeshadow makeup palette"]),
    ("腮红", "beauty", ["powder or cream blush compact"]),
    ("化妆刷", "beauty", ["soft bristle makeup brushes or beauty sponge"]),
    ("精华液", "beauty", ["skincare serum dropper bottle, toner or lotion bottle"]),
    ("面霜", "beauty", ["skincare moisturizer cream jar"]),
    ("面膜", "beauty", ["sheet facial mask packet"]),
    ("防晒霜", "beauty", ["sunscreen tube"]),
    ("护手霜", "beauty", ["squeeze tube of scented hand cream"]),
    ("吹风机", "beauty", ["hair dryer or curling iron"]),

    # ==================== 16. 家居 home ====================
    ("台灯", "home", ["warm glowing desk lamp or bedside night light"]),
    ("香薰蜡烛", "home", ["lit scented jar candle with warm flame or reed diffuser"]),
    ("抱枕", "home", ["soft throw pillow cushion or folded cozy blanket"]),
    ("沙发", "home", ["comfortable living room sofa couch or armchair"]),
    ("书桌", "home", ["wooden study desk or dining table"]),
    ("时钟", "home", ["wall clock, desk alarm clock or sand hourglass"]),
    ("收纳篮", "home", ["woven storage basket or organizer box"]),
    ("存钱罐", "home", ["cute piggy bank"]),
    ("电风扇", "home", ["portable desk fan or room humidifier"]),
    ("钥匙", "home", ["house keys on keyring"]),

    # ==================== 17. 厨房 kitchen ====================
    ("平底锅", "kitchen", ["frying pan skillet or wok on stove"]),
    ("砂锅", "kitchen", ["enameled Dutch oven pot or clay casserole pot"]),
    ("空气炸锅", "kitchen", ["countertop air fryer or toaster oven"]),
    ("餐盘", "kitchen", ["ceramic dinner plate, bowl or wooden spoon chopsticks tableware"]),
    ("便当盒", "kitchen", ["empty reusable lunch box container"]),

    # ==================== 18. 运动 sport ====================
    ("羽毛球", "sport", ["badminton shuttlecock and racket"]),
    ("网球", "sport", ["fuzzy yellow tennis ball and tennis racket"]),
    ("乒乓球", "sport", ["table tennis paddle and ping-pong ball"]),
    ("篮球", "sport", ["orange basketball or soccer ball"]),
    ("滑板", "sport", ["skateboard or snowboard"]),
    ("自行车", "sport", ["road bicycle or city bike"]),
    ("哑铃", "sport", ["fitness dumbbells, kettlebell or yoga mat"]),
    ("帐篷", "sport", ["outdoor camping tent on grass"]),
    ("奖牌", "sport", ["finisher marathon sports medal with ribbon"]),

    # ==================== 19. 音乐 music ====================
    ("吉他", "music", ["acoustic wooden guitar, electric guitar or ukulele"]),
    ("钢琴", "music", ["black and white piano keyboard keys"]),
    ("小提琴", "music", ["wooden violin or cello with bow"]),
    ("古筝", "music", ["traditional Chinese plucked zither guzheng or pipa"]),
    ("架子鼓", "music", ["drum kit"]),
    ("黑胶唱片", "music", ["black vinyl record disc with album sleeve"]),
    ("演唱会", "music", ["live concert stage lights with cheering crowd"]),

    # ==================== 20. 出行 travel ====================
    ("高铁票", "travel", ["printed blue or paper train ticket, boarding pass flight ticket stub"]),
    ("护照", "travel", ["travel passport booklet"]),
    ("行李箱", "travel", ["rolling hardshell travel suitcase luggage"]),
    ("高铁", "travel", ["sleek bullet high-speed train at station platform"]),
    ("地铁", "travel", ["subway metro train car or bus"]),
    ("飞机", "travel", ["airplane wing viewed through cabin window above clouds or passenger jet"]),
    ("小汽车", "travel", ["passenger car or taxi on street"]),
    ("小电驴", "travel", ["electric scooter moped or motorcycle"]),
    ("轮渡", "travel", ["boat or ferry on river or sea"]),
    ("路牌", "travel", ["city street name sign or traffic light"]),

    # ==================== 21. 风景 scenery ====================
    ("日落晚霞", "scenery", ["glowing orange pink sunset afterglow clouds in evening sky"]),
    ("蓝天白云", "scenery", ["fluffy white cumulus clouds floating in bright blue sky"]),
    ("彩虹", "scenery", ["colorful rainbow arc across sky"]),
    ("满月", "scenery", ["bright moon or starry night sky"]),
    ("大海", "scenery", ["ocean waves lapping on sandy beach coastline"]),
    ("湖边", "scenery", ["calm lake or river reflecting trees and sky"]),
    ("雪山", "scenery", ["snow-capped mountain peaks or green valley"]),
    ("公园", "scenery", ["sunny green park lawn with trees and bench"]),
    ("雪景", "scenery", ["snow-covered winter trees, street or cute snowman"]),
    ("大桥", "scenery", ["illuminated suspension bridge over river"]),
    ("古建筑", "scenery", ["traditional Chinese temple eaves, pagoda or historic castle"]),
    ("城市夜景", "scenery", ["city skyline buildings lit up at night"]),

    # ==================== 22. 逛逛 shop ====================
    ("便利店", "shop", ["brightly lit convenience store or supermarket shelves packed with snacks and drinks"]),
    ("菜市场", "shop", ["bustling farmers market or night market food stalls"]),
    ("咖啡馆", "shop", ["cozy cafe storefront, bakery display case or restaurant interior"]),
    ("电影票", "shop", ["printed cinema movie ticket stub or exhibition ticket"]),
    ("美术馆展览", "shop", ["art gallery museum exhibition hall with framed paintings"]),
    ("自动贩卖机", "shop", ["colorful street beverage vending machine"]),
    ("购物车", "shop", ["supermarket shopping cart or paper shopping bag"]),

    # ==================== 23. 健康 health ====================
    ("创可贴", "health", ["adhesive bandage strip or first-aid kit box"]),
    ("体温计", "health", ["digital fever thermometer"]),
    ("体重秤", "health", ["bathroom floor body weight scale"]),
    ("维生素", "health", ["daily vitamin gummy supplements"]),
    ("蒸汽眼罩", "health", ["soft sleep eye mask"]),
    ("口罩", "health", ["disposable protective face mask"]),
    ("暖宝宝", "health", ["hand warmer heat pack pouch"]),
    ("眼药水", "health", ["small eye drops bottle"]),

    # ==================== 24. 扩展高频中式美食与日常细项（补足 700+ 全覆盖词表） ====================
    ("冷锅串串", "food", ["skewers of meat, tripe and vegetables steeped in a bowl of spicy red Sichuan broth"]),
    ("冒菜", "food", ["Sichuan maocai bowl filled with lotus root, beef, quail eggs and chili oil"]),
    ("烤面筋", "food", ["spiral twisted grilled wheat gluten skewers brushed with red chili cumin sauce"]),
    ("烤苕皮", "food", ["grilled chewy sweet potato skin street snack topped with pickled radish and scallions"]),
    ("铁板鱿鱼", "food", ["sizzling teppanyaki grilled squid tentacles on skewers with spicy sauce"]),
    ("炸鲜奶", "food", ["golden crispy deep-fried milk custard sticks on a plate"]),
    ("肉松面包", "food", ["soft bakery bun topped with savory pork floss and salad dressing"]),
    ("海鲜粥", "food", ["savory Cantonese seafood rice congee bowl with shrimp, crab and ginger"]),
    ("八宝粥", "food", ["sweet Chinese eight-treasure multigrain red bean porridge bowl"]),
    ("南瓜粥", "food", ["smooth golden pumpkin porridge soup in a bowl"]),
    ("紫薯", "food", ["steamed purple sweet potatoes"]),
    ("水煮蛋", "food", ["peeled hard-boiled or soft-boiled white egg cut in half"]),
    ("蒸水蛋", "food", ["silky smooth Chinese steamed egg custard in a bowl with soy sauce and scallions"]),
    ("葱油饼", "food", ["crispy pan-fried Chinese flaky green scallion pancake"]),
    ("韭菜盒子", "food", ["pan-fried half-moon Chinese chive and egg turnover pocket"]),
    ("烧饼", "food", ["sesame-crusted baked Chinese flatbread shaobing"]),
    ("红糖糍粑", "food", ["fried glutinous rice cake sticks drizzled with dark brown sugar syrup and soybean powder"]),
    ("萝卜糕", "food", ["pan-fried golden Cantonese turnip cake dim sum cubes"]),
    ("叉烧包", "food", ["fluffy white Cantonese steamed BBQ pork bun split open on top"]),
    ("花卷", "food", ["steamed twisted layered Chinese scallion flower bread roll"]),
    ("刀削面", "food", ["thick ribbon-like Chinese knife-cut noodles in savory beef soup"]),
    ("担担面", "food", ["Sichuan dandan noodles topped with spicy minced pork, crushed peanuts and scallions"]),
    ("炒面", "food", ["wok-fried chow mein noodles with shredded cabbage, carrot, egg and soy sauce"]),
    ("椰子鸡", "food", ["Hainan coconut chicken hotpot with tender chicken pieces and white coconut strips"]),
    ("铜锅涮肉", "food", ["traditional Beijing brass charcoal hotpot with thin mutton rolls"]),
    ("部队锅", "food", ["Korean army stew budae jjigae pot with ramen noodles, sausage, spam, kimchi and cheese"]),
    ("焗饭", "food", ["baked rice gratin topped with browned bubbling melted mozzarella cheese"]),
    ("玉米片", "food", ["crispy tortilla nacho chips with salsa or cheese dip"]),
    ("洋葱圈", "food", ["golden battered crispy fried onion rings"]),
    ("天妇罗", "food", ["light crispy Japanese battered fried shrimp and vegetable tempura"]),
    ("秋刀鱼", "food", ["salt-grilled whole Pacific saury or mackerel fish with lemon wedge"]),
    ("东坡肉", "food", ["thick square braised Dongpo pork belly glistening in rich brown sauce"]),
    ("回锅肉", "food", ["Sichuan twice-cooked pork slices stir-fried with green garlic leeks"]),
    ("水煮鱼", "food", ["large bowl of poached fish fillets covered in red chili peppers and Sichuan peppercorns"]),
    ("辣子鸡", "food", ["crispy diced chicken stir-fried in a mound of dried red Sichuan chilies"]),
    ("口水鸡", "food", ["chilled poached chicken slices drenched in red chili sesame peanut sauce"]),
    ("猪脚饭", "food", ["tender braised pork trotter leg over rice with pickled mustard greens and滷蛋"]),
    ("黄焖鸡", "food", ["braised chicken pieces with shiitake mushrooms and green peppers in a clay pot"]),
    ("酸辣土豆丝", "food", ["stir-fried julienned shredded potatoes with red chili peppers"]),
    ("蒜蓉扇贝", "food", ["steamed or grilled scallops on shells topped with golden garlic and glass noodles"]),
    ("清蒸鱼", "food", ["whole Cantonese steamed fish garnished with shredded scallions, ginger and soy sauce"]),
    ("莲藕排骨汤", "food", ["Chinese lotus root and pork rib soup in a ceramic bowl"]),
    ("番茄牛腩", "food", ["rich red tomato beef brisket stew in a pot or bowl"]),
    ("卤猪蹄", "food", ["glossy dark soy-braised pig trotters"]),
    ("鸭脖", "food", ["spicy braised Wuhan duck neck snacks cut into segments"]),
    ("土豆泥", "food", ["creamy whipped mashed potatoes with gravy"]),
    ("彩椒", "food", ["fresh red, yellow and green bell peppers"]),
    ("黄瓜", "food", ["fresh green cucumbers or smashed cucumber salad"]),

    # 扩展饮品与咖啡
    ("泰式奶茶", "drink", ["vivid orange Thai iced milk tea in a tall glass or plastic bag cup"]),
    ("烧仙草", "drink", ["black grass jelly dessert drink with milk, red beans, peanuts and taro balls"]),
    ("茉莉奶绿", "drink", ["pale creamy jasmine green milk tea in a paper or clear cup"]),
    ("冰红茶", "drink", ["chilled bottled or glass iced lemon black tea"]),
    ("菊花茶", "drink", ["herbal chrysanthemum flower tea steeped in hot water"]),
    ("枸杞红枣茶", "drink", ["Chinese wellness tea with red goji berries and jujube dates in a mug"]),
    ("冷泡茶", "drink", ["bottle of cold-brew tea with whole tea leaves steeping inside"]),
    ("葡萄汁", "drink", ["dark purple grape juice in a glass"]),
    ("绿豆汤", "drink", ["chilled Chinese mung bean soup drink in a bowl or glass"]),
    ("威士忌", "drink", ["amber whiskey on a large crystal ice ball in a rocks glass"]),
    ("果酒", "drink", ["pastel sweet fruit wine or berry liqueur in a small glass"]),
    ("冷水壶", "drink", ["clear glass or plastic water pitcher jug on table"]),
    ("吸管杯", "drink", ["cute glass or plastic tumbler cup with reusable straw"]),
    ("燕麦拿铁", "coffee", ["oat milk latte coffee cup"]),
    ("气泡美式", "coffee", ["sparkling iced espresso tonic with fizzy bubbles and lemon peel"]),
    ("冰滴咖啡", "coffee", ["glass cold-drip coffee tower or bottle of Dutch iced coffee"]),
    ("法压壶", "coffee", ["glass and metal plunger French press coffee maker"]),

    # 扩展烘焙甜点与水果
    ("杏仁可颂", "dessert", ["baked croissant topped with sliced toasted almonds and powdered sugar"]),
    ("鲷鱼烧", "dessert", ["fish-shaped Japanese taiyaki waffle pastry filled with red bean or custard"]),
    ("雪媚娘", "dessert", ["plump round white snowy mochi skin pastry filled with cream and fruit"]),
    ("驴打滚", "dessert", ["Beijing rolled glutinous rice cake coated in yellow roasted soybean flour"]),
    ("桂花糕", "dessert", ["translucent or white Chinese osmanthus cake sprinkled with golden osmanthus flowers"]),
    ("鲜花饼", "dessert", ["Yunnan flaky rose flower pastry cake"]),
    ("凤梨酥", "dessert", ["rectangular golden Taiwanese pineapple shortcake brick"]),
    ("黑森林蛋糕", "dessert", ["Black Forest chocolate sponge cake with whipped cream and cherries"]),
    ("毛巾卷", "dessert", ["rolled crepe cake dusted like a folded towel with cocoa or matcha powder"]),
    ("芒果糯米饭", "dessert", ["Thai mango sticky rice with yellow mango slices and coconut cream"]),
    ("酒酿圆子", "dessert", ["sweet fermented rice wine soup with mini汤圆 rice balls and osmanthus"]),
    ("甜筒", "dessert", ["crispy wafer cone topped with soft serve vanilla or chocolate ice cream"]),
    ("爆米花", "dessert", ["bucket or bowl of fluffy caramel or buttered popcorn"]),
    ("薯片", "dessert", ["crispy potato chips snack"]),
    ("棒棒糖", "dessert", ["colorful swirl or round lollipop candy on a stick"]),
    ("牛轧糖", "dessert", ["white chewy almond or peanut nougat candy pieces"]),
    ("树莓", "fruit", ["bright red raspberries or blackberries"]),
    ("阳光玫瑰", "fruit", ["plump seedless jade-green Shine Muscat grape cluster"]),
    ("黄桃", "fruit", ["golden yellow peaches"]),
    ("西梅", "fruit", ["purple-blue fresh plums prunes"]),
    ("枇杷", "fruit", ["round golden-orange loquat fruits"]),
    ("芭乐", "fruit", ["green guava fruit sliced showing soft pink center"]),
    ("百香果", "fruit", ["wrinkled purple passion fruit halved showing golden tangy pulp"]),
    ("冬枣", "fruit", ["crisp red-and-green fresh winter jujube dates"]),
    ("坚果", "fruit", ["mixed roasted almonds, walnuts, cashews and pistachios"]),

    # 扩展萌宠与花草
    ("美短猫", "cat", ["silver classic tabby American Shorthair cat with swirl pattern"]),
    ("加菲猫", "cat", ["plush chubby flat-faced Exotic Shorthair Garfield cat"]),
    ("无毛猫", "cat", ["wrinkled hairless Sphynx cat with large ears"]),
    ("缅因猫", "cat", ["large tufted-ear fluffy Maine Coon cat"]),
    ("小奶猫", "cat", ["tiny adorable baby kitten"]),
    ("阿拉斯加犬", "dog", ["giant fluffy black-and-white Alaskan Malamute dog"]),
    ("巴哥", "dog", ["wrinkly fawn Pug dog with dark mask face"]),
    ("吉娃娃", "dog", ["tiny smooth-coated or long-haired Chihuahua dog"]),
    ("马尔济斯", "dog", ["silky pure white small Maltese puppy dog"]),
    ("牧羊犬", "dog", ["fluffy Shetland Sheepdog, Old English Sheepdog or German Shepherd"]),
    ("中华田园犬", "dog", ["loyal yellow Chinese native pastoral dog"]),
    ("龙猫", "animal", ["fluffy gray chinchilla pet"]),
    ("梅花鹿", "animal", ["spotted sika deer or fawn"]),
    ("浣熊", "animal", ["masked raccoon"]),
    ("狐狸", "animal", ["red or white fox"]),
    ("考拉", "animal", ["fuzzy gray koala hugging eucalyptus tree branch"]),
    ("海豚", "animal", ["dolphin or seal in blue water"]),
    ("猫头鹰", "animal", ["round-eyed owl bird"]),
    ("孔雀", "animal", ["peacock with iridescent blue-green tail feathers"]),
    ("小鸡", "animal", ["fluffy yellow baby chick"]),
    ("小丑鱼", "animal", ["orange and white striped clownfish in coral reef"]),
    ("锦鲤", "animal", ["patterned red-and-white koi fish in pond"]),
    ("蜗牛", "animal", ["small spiral-shelled garden snail"]),
    ("蜻蜓", "animal", ["dragonfly insect perched on stem"]),
    ("瓢虫", "animal", ["red ladybug with black spots on green leaf"]),
    ("海星", "animal", ["starfish or hermit crab on beach sand"]),
    ("白玫瑰", "plant", ["pure white rose bouquet"]),
    ("粉玫瑰", "plant", ["soft pink rose blossoms"]),
    ("蝴蝶兰", "plant", ["arching stem of moth orchid flowers in pot"]),
    ("栀子花", "plant", ["creamy white gardenia blossom with glossy dark green leaves"]),
    ("风信子", "plant", ["dense spike of blue, pink or white hyacinth flowers"]),
    ("水仙花", "plant", ["white and yellow narcissus daffodil flowers"]),
    ("桃花", "plant", ["pink peach or plum blossoms on spring branches"]),
    ("海棠花", "plant", ["clusters of pink crabapple begonia blossoms"]),
    ("铃兰", "plant", ["tiny white bell-shaped lily of the valley flowers"]),
    ("山茶花", "plant", ["layered red or pink camellia flower"]),
    ("三角梅", "plant", ["vibrant magenta papery bougainvillea flowers"]),
    ("绿萝", "plant", ["trailing green pothos ivy leaves in a pot"]),
    ("吊兰", "plant", ["variegated spider plant with arching striped leaves"]),
    ("琴叶榕", "plant", ["indoor fiddle-leaf fig tree with large violin-shaped leaves"]),
    ("尤加利叶", "plant", ["silvery-green round eucalyptus stems"]),
    ("苔藓", "plant", ["lush velvety green moss terrarium"]),
    ("落叶", "plant", ["autumn fallen dry leaves on ground"]),
    ("小红果", "plant", ["red winterberry holly branches in vase"]),

    # 扩展文具、潮玩、数码、美妆、穿搭、生活场景
    ("活页本", "stationery", ["ring-binder loose-leaf notebook organizer"]),
    ("方格本", "stationery", ["open grid-ruled paper notebook"]),
    ("圆珠笔", "stationery", ["click ballpoint pen or mechanical pencil"]),
    ("马克笔", "stationery", ["dual-tip art markers set"]),
    ("毛笔", "stationery", ["traditional bamboo Chinese calligraphy brush and inkstone"]),
    ("贺卡", "stationery", ["folded pop-up or illustrated greeting card"]),
    ("火漆印章", "stationery", ["melted wax seal stamp on envelope with brass stamp head"]),
    ("笔筒", "stationery", ["desk pen cup filled with pens, scissors and rulers"]),
    ("卷笔刀", "stationery", ["pencil sharpener"]),
    ("剪刀", "stationery", ["small craft scissors"]),
    ("回形针", "stationery", ["metal paperclips or binder clips"]),
    ("文件夹", "stationery", ["plastic file folder or clipboard"]),
    ("计算器", "stationery", ["compact desktop calculator"]),
    ("调色盘", "stationery", ["paint mixing palette smeared with colors"]),
    ("小说", "book", ["thick paperback novel book"]),
    ("诗集", "book", ["slim clothbound poetry or essay book"]),
    ("图书馆", "book", ["quiet reading room tables and tall bookshelves in library"]),
    ("色纸", "toy", ["square gold-edged anime illustration shikishi board"]),
    ("透卡", "toy", ["transparent printed acrylic anime framing card held up to scenery"]),
    ("镭射票", "toy", ["holographic iridescent anime laser ticket collectible"]),
    ("粘土人", "toy", ["chibi cute big-headed anime Nendoroid figure"]),
    ("食玩", "toy", ["tiny detailed miniature food or room re-ment toy set"]),
    ("抓娃娃机", "toy", ["arcade claw machine filled with plushies"]),
    ("泡泡", "toy", ["iridescent floating soap bubbles in sunlight"]),
    ("摩天轮", "toy", ["giant Ferris wheel against sky"]),
    ("秋千", "toy", ["park swing"]),
    ("游戏机", "toy", ["retro arcade game cabinet or handheld toy game"]),
    ("台式电脑", "digital", ["desktop PC setup with glowing case and monitor"]),
    ("有线耳机", "digital", ["wired in-ear earphones plugged into phone or player"]),
    ("麦克风", "digital", ["condenser studio microphone on stand"]),
    ("胶片相机", "digital", ["vintage 35mm rangefinder or SLR film camera"]),
    ("拍立得相纸", "digital", ["stack or spread of mini instant polaroid photo prints"]),
    ("三脚架", "digital", ["camera tripod or selfie stick gimbal"]),
    ("数据线", "digital", ["braided USB charging cable and wall adapter"]),
    ("口袋打印机", "digital", ["mini thermal pocket sticker printer"]),
    ("电子钟", "digital", ["LED digital desk clock"]),
    ("黑胶唱片机", "digital", ["turntable record player spinning a vinyl LP"]),
    ("唇釉", "beauty", ["glossy liquid lip tint wand tube"]),
    ("洁面乳", "beauty", ["foaming facial cleanser tube"]),
    ("爽肤水", "beauty", ["toner skincare bottle or facial mist spray"]),
    ("眼霜", "beauty", ["small eye cream tube or jar"]),
    ("身体乳", "beauty", ["pump bottle of body lotion or body wash"]),
    ("卷发棒", "beauty", ["ceramic hair curling iron or straightener"]),
    ("梳子", "beauty", ["wooden paddle hairbrush or comb"]),
    ("化妆镜", "beauty", ["handheld mirror or lit vanity makeup mirror"]),
    ("针织开衫", "clothing", ["buttoned knit cardigan sweater"]),
    ("风衣", "clothing", ["classic beige double-breasted trench coat"]),
    ("大衣", "clothing", ["long wool winter overcoat"]),
    ("西装", "clothing", ["tailored blazer suit jacket"]),
    ("旗袍", "clothing", ["fitted Chinese embroidered cheongsam qipao dress"]),
    ("泳衣", "clothing", ["swimsuit swimwear"]),
    ("跑鞋", "clothing", ["lightweight cushioned running shoes"]),
    ("玛丽珍鞋", "clothing", ["buckle-strap Mary Jane flat or heeled shoes"]),
    ("高跟鞋", "clothing", ["dressy high-heeled pumps"]),
    ("凉鞋", "clothing", ["summer strappy sandals"]),
    ("手套", "clothing", ["warm knitted winter mittens or gloves"]),
    ("贝雷帽", "clothing", ["wool beret hat or knit beanie"]),
    ("眼镜", "clothing", ["clear optical prescription glasses"]),
    ("手链", "clothing", ["beaded crystal bracelet or silver bangle on wrist"]),
    ("戒指", "clothing", ["gold or silver finger ring"]),
    ("耳环", "clothing", ["pair of earrings or ear studs"]),
    ("发圈", "clothing", ["fabric hair tie scrunchie"]),
    ("斜挎包", "clothing", ["small leather crossbody shoulder bag"]),
    ("痛包", "clothing", ["clear-window ita bag decorated with anime pin badges"]),
    ("毛线", "clothing", ["balls of colorful knitting yarn wool with crochet hook"]),
    ("小夜灯", "home", ["cute soft silicone glowing bedside night light"]),
    ("毛毯", "home", ["cozy knitted throw blanket on bed or couch"]),
    ("椅子", "home", ["wooden dining chair, folding chair or rocking chair"]),
    ("挂钟", "home", ["round wall clock"]),
    ("沙漏", "home", ["glass sand timer hourglass"]),
    ("浴缸", "home", ["white bathtub with bubbles"]),
    ("加湿器", "home", ["mist humidifier diffuser on table"]),
    ("炒锅", "kitchen", ["Chinese round-bottom wok or cast-iron frying pan"]),
    ("烤箱", "kitchen", ["countertop baking oven with warm light inside"]),
    ("电饭煲", "kitchen", ["electric rice cooker pot"]),
    ("华夫饼机", "kitchen", ["waffle maker iron"]),
    ("大碗", "kitchen", ["ceramic soup bowl"]),
    ("木勺", "kitchen", ["wooden cooking spoon spatula and chopsticks"]),
    ("足球", "sport", ["black and white soccer ball on grass field"]),
    ("排球", "sport", ["volleyball or baseball"]),
    ("飞盘", "sport", ["plastic flying disc frisbee on lawn"]),
    ("滑雪板", "sport", ["snowboard or skis on white snow slope"]),
    ("跳绳", "sport", ["jump rope"]),
    ("瑜伽垫", "sport", ["rolled yoga fitness mat"]),
    ("尤克里里", "music", ["small four-string wooden ukulele"]),
    ("大提琴", "music", ["wooden cello"]),
    ("长笛", "music", ["silver concert flute or bamboo flute"]),
    ("萨克斯", "music", ["brass saxophone or trumpet"]),
    ("口琴", "music", ["harmonica or ceramic ocarina"]),
    ("八音盒", "music", ["wooden wind-up music box"]),
    ("登机牌", "travel", ["airline boarding pass stub at airport gate"]),
    ("门票", "travel", ["scenic spot or theme park admission ticket"]),
    ("火车", "travel", ["passenger train on railway tracks"]),
    ("公交车", "travel", ["city bus or double-decker bus on street"]),
    ("出租车", "travel", ["street taxi cab"]),
    ("摩托车", "travel", ["motorcycle parked on street"]),
    ("红绿灯", "travel", ["pedestrian crosswalk traffic signal light"]),
    ("星空", "scenery", ["starry night sky or Milky Way"]),
    ("沙滩", "scenery", ["golden sandy beach with seashells and waves"]),
    ("森林", "scenery", ["sunlit green forest woods trail"]),
    ("雪人", "scenery", ["cute snowman built in winter snow"]),
    ("灯塔", "scenery", ["coastal lighthouse tower by the sea"]),
    ("喷泉", "scenery", ["water fountain in plaza or park"]),
    ("长椅", "scenery", ["wooden park bench under trees"]),
    ("寺院", "scenery", ["red-walled Chinese Buddhist temple or incense burner"]),
    ("城堡", "scenery", ["storybook castle spires"]),
    ("窗外", "scenery", ["scenic view framed through a room or train window"]),
    ("超市", "shop", ["supermarket grocery aisles"]),
    ("夜市", "shop", ["glowing street food night market stalls with signs"]),
    ("面包店", "shop", ["warmly lit bakery counter filled with freshly baked breads and pastries"]),
    ("花店", "shop", ["florist shop buckets overflowing with colorful fresh flowers"]),
    ("电影院", "shop", ["cinema theater screen auditorium seats"]),
    ("游乐园", "shop", ["colorful theme park amusement rides"]),
]

# 10 种共享向量空间的画面氛围（零额外推理成本顺带识别）
RAW_VIBES: List[Tuple[str, str, List[str]]] = [
    ("hot_steaming", "热气腾腾", [
        "steaming hot freshly cooked food or hot beverage with rising warm steam",
        "warm comforting hot soup bowl or hot mug in cozy indoor light",
    ]),
    ("iced_cool", "冰爽清凉", [
        "chilled iced cold drink filled with ice cubes and condensation droplets",
        "frosty refreshing summer cold beverage or frozen ice dessert",
    ]),
    ("cozy_desk", "书桌一角", [
        "tidy cozy study desk workspace corner with notebook, stationery and warm lamp",
        "overhead flatlay on wooden desk table indoors",
    ]),
    ("sunny_outdoor", "户外阳光", [
        "bright sunny outdoor natural daylight with dappled warm sunlight and blue sky",
        "outdoor walk in bright sunshine",
    ]),
    ("warm_night", "夜晚暖光", [
        "warm golden indoor lamp light or glowing street lights at night",
        "cozy dim evening atmosphere with warm ambient lighting",
    ]),
    ("rainy_window", "雨天窗边", [
        "raindrops on glass window pane on a gloomy rainy wet day",
        "wet rainy street reflection",
    ]),
    ("cute_plush", "软萌治愈", [
        "adorable pastel kawaii plushie cute chibi collectible toy aesthetic",
        "fluffy cute pet or soft pastel adorable object",
    ]),
    ("feast_share", "丰盛聚餐", [
        "abundant dinner feast table crowded with many delicious dishes shared together",
        "lively restaurant banquet table spread",
    ]),
    ("fresh_bloom", "清新花草", [
        "fresh blooming floral bouquet and lush green botanical leaves",
        "spring garden flowers in fresh natural light",
    ]),
    ("retro_film", "胶片复古", [
        "nostalgic vintage 35mm film photography warm grain and retro polaroid aesthetic",
        "retro analog camera aesthetic",
    ]),
]


class VisionEncoderOnly(torch.nn.Module):
    def __init__(self, clip_model: CLIPModel):
        super().__init__()
        self.vision_model = clip_model.vision_model
        self.visual_projection = clip_model.visual_projection

    def forward(self, pixel_values: torch.Tensor) -> torch.Tensor:
        vision_out = self.vision_model(pixel_values=pixel_values)
        embeds = self.visual_projection(vision_out.pooler_output)
        embeds = embeds / embeds.norm(p=2, dim=-1, keepdim=True).clamp(min=1e-12)
        return embeds


def convert_conv_weights_to_fp16(model_proto: onnx.ModelProto) -> onnx.ModelProto:
    """
    将未走 4-bit 量化的大型浮点卷积权重（如 ViT patch_embedding 6.3MB FP32）压缩为 FP16 + Cast，
    零整数算子开销即可立减 ~3.1MB 体积，同时保持 >0.99999 的卷积精度与极速 WASM 兼容性。
    """
    init_map = {init.name: init for init in model_proto.graph.initializer}
    cast_nodes = []
    for node in model_proto.graph.node:
        if node.op_type == "Conv" and len(node.input) >= 2 and node.input[1] in init_map:
            w_name = node.input[1]
            w_init = init_map[w_name]
            arr = numpy_helper.to_array(w_init)
            if arr.dtype == np.float32 and arr.size >= 4096:
                fp16_name = w_name + "_fp16"
                cast_out = w_name + "_f32_cast"
                fp16_tensor = numpy_helper.from_array(arr.astype(np.float16), name=fp16_name)
                model_proto.graph.initializer.remove(w_init)
                model_proto.graph.initializer.append(fp16_tensor)
                cast_node = helper.make_node(
                    "Cast",
                    inputs=[fp16_name],
                    outputs=[cast_out],
                    to=TensorProto.FLOAT,
                    name=f"Cast_{w_name}_to_fp32",
                )
                node.input[1] = cast_out
                cast_nodes.append(cast_node)
    for idx, cn in enumerate(cast_nodes):
        model_proto.graph.node.insert(idx, cn)
    return model_proto


def encode_prompt_group(
    model: CLIPModel,
    tokenizer: CLIPTokenizer,
    device: torch.device,
    phrases: List[str],
) -> np.ndarray:
    texts: List[str] = []
    for ph in phrases:
        for tpl in PROMPT_TEMPLATES:
            texts.append(tpl.format(p=ph))
    inputs = tokenizer(texts, padding=True, truncation=True, max_length=77, return_tensors="pt").to(device)
    with torch.no_grad():
        t_out = model.text_model(**inputs)
        emb = model.text_projection(t_out.pooler_output)
        emb = emb / emb.norm(p=2, dim=-1, keepdim=True).clamp(min=1e-12)
        mean_emb = emb.mean(dim=0)
        mean_emb = mean_emb / mean_emb.norm(p=2).clamp(min=1e-12)
    return mean_emb.detach().cpu().numpy().astype(np.float32)


def infer_concept_traits(name: str, category: str) -> dict:
    """与 src/ai/taxonomy.ts 中的 inferTraits 保持完全同源的语义槽位标注"""
    drink_vessels = {"保温杯", "随行杯", "玻璃杯", "水杯", "茶壶", "高脚杯", "冷水壶", "吸管杯"}
    coffee_gear = {"咖啡豆", "挂耳咖啡", "马克杯", "咖啡机", "摩卡壶", "手冲壶", "法压壶"}
    non_blooming_plants = {"干花", "多肉", "仙人掌", "盆栽", "龟背竹", "四叶草", "银杏叶", "枫叶", "松果", "蘑菇", "花瓶", "绿萝", "吊兰", "琴叶榕", "尤加利叶", "苔藓", "落叶", "小红果"}
    writable = {"手账本", "笔记本", "速写本", "活页本", "方格本", "钢笔", "中性笔", "圆珠笔", "彩铅", "荧光笔", "马克笔", "画笔", "毛笔", "便签", "明信片", "贺卡", "信封", "墨水"}
    screen_devices = {"手机", "平板电脑", "笔记本电脑", "台式电脑", "显示器", "电纸书", "掌机", "智能手表", "投影仪"}
    garment_pieces = {"T恤", "卫衣", "衬衫", "针织开衫", "毛衣", "外套", "风衣", "大衣", "羽绒服", "西装", "连衣裙", "旗袍", "汉服", "睡衣", "泳衣"}
    non_wearable = {"手提包", "斜挎包", "双肩包", "帆布包", "痛包", "钱包", "雨伞", "毛线"}
    non_take_home = {"气球", "旋转木马", "烟花", "抓娃娃机", "泡泡", "摩天轮", "秋千"}
    places = {"书店", "图书馆", "便利店", "超市", "菜市场", "夜市", "咖啡馆", "面包店", "花店", "美术馆展览", "电影院", "游乐园"}

    t = {}
    if name in places:
        t["isPlace"] = True
    if category == "food" and not t.get("isPlace"):
        t["edible"] = True
    elif category in ("fruit", "dessert") and not t.get("isPlace"):
        t["edible"] = True
        t["sweetTreat"] = True
    elif category == "drink" and name not in drink_vessels:
        t["drinkable"] = True
    elif category == "coffee" and name not in coffee_gear:
        t["drinkable"] = True
    elif category == "plant" and name not in non_blooming_plants:
        t["blooming"] = True
    elif category == "stationery" and name in writable:
        t["writable"] = True
    elif category == "digital" and name in screen_devices:
        t["screenDevice"] = True
    elif category == "clothing":
        if name in garment_pieces:
            t["garmentPiece"] = True
            t["wearable"] = True
        elif name not in non_wearable:
            t["wearable"] = True
    elif category == "toy" and name not in non_take_home:
        t["takeHome"] = True
    return t


def main() -> None:
    parser = argparse.ArgumentParser(description="构建 Pickday 开放词表与视觉编码器 ONNX")
    parser.add_argument("--vocab-only", action="store_true", help="若 vision-encoder.onnx 已存在则跳过重复导出")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    out_dir = repo_root / "public" / "models"
    out_dir.mkdir(parents=True, exist_ok=True)

    # 去重校验：同名中文概念若不小心重复声明则合并英文提示短语
    merged_concepts: dict[str, Tuple[str, List[str]]] = {}
    concept_order: List[str] = []
    for zh_name, cat, phrases in RAW_CONCEPTS:
        if zh_name not in merged_concepts:
            merged_concepts[zh_name] = (cat, list(phrases))
            concept_order.append(zh_name)
        else:
            merged_concepts[zh_name][1].extend(phrases)

    print(f"[build-vocab] 加载模型 {MODEL_ID} ({MODEL_LICENSE}) ...")
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    clip_model = CLIPModel.from_pretrained(MODEL_ID).eval().to(device)
    tokenizer = CLIPTokenizer.from_pretrained(MODEL_ID)
    dim = int(clip_model.config.projection_dim)

    print(f"[build-vocab] 正在编码 {len(concept_order)} 个中文日常概念 + {len(RAW_VIBES)} 种视觉氛围 (device={device}) ...")
    concept_vecs = np.zeros((len(concept_order), dim), dtype=np.float32)
    concepts_json = []
    for idx, zh_name in enumerate(concept_order):
        cat, phrases = merged_concepts[zh_name]
        concept_vecs[idx] = encode_prompt_group(clip_model, tokenizer, device, phrases)
        traits = infer_concept_traits(zh_name, cat)
        item = {"name": zh_name, "category": cat}
        if traits:
            item["traits"] = traits
        concepts_json.append(item)

    vibe_vecs = np.zeros((len(RAW_VIBES), dim), dtype=np.float32)
    vibes_json = []
    for idx, (v_key, v_label, phrases) in enumerate(RAW_VIBES):
        vibe_vecs[idx] = encode_prompt_group(clip_model, tokenizer, device, phrases)
        vibes_json.append({"key": v_key, "label": v_label})

    # 写出 PKVC v1 Float16 紧凑二进制词表
    all_fp16 = np.vstack([concept_vecs, vibe_vecs]).astype(np.float16)
    header = struct.pack(
        "<4sHHHHHH",
        b"PKVC",
        1,  # version
        2,  # dtypeCode: 2 = float16
        dim,
        len(concept_order),
        len(RAW_VIBES),
        526,  # scale * 10
    )
    vocab_bin_path = out_dir / "zh-vocab.bin"
    with open(vocab_bin_path, "wb") as f:
        f.write(header)
        f.write(all_fp16.tobytes(order="C"))

    vocab_meta = {
        "version": 1,
        "model": MODEL_ID,
        "license": MODEL_LICENSE,
        "imageSize": IMAGE_SIZE,
        "imageMean": IMAGE_MEAN,
        "imageStd": IMAGE_STD,
        "dim": dim,
        "dtype": "float16",
        "temperature": 0.019,
        "minSim": 0.185,
        "minVibeSim": 0.205,
        "concepts": concepts_json,
        "vibes": vibes_json,
    }
    vocab_json_path = out_dir / "zh-vocab.json"
    vocab_json_path.write_text(json.dumps(vocab_meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(
        f"[build-vocab] 词表已写入: zh-vocab.bin ({vocab_bin_path.stat().st_size / 1024:.1f} KB), "
        f"zh-vocab.json ({vocab_json_path.stat().st_size / 1024:.1f} KB), 概念数={len(concept_order)}"
    )

    # 导出并量化视觉编码器 ONNX
    vision_onnx_path = out_dir / "vision-encoder.onnx"
    if args.vocab_only and vision_onnx_path.exists():
        print(f"[build-vocab] --vocab-only: 复用已存在的 {vision_onnx_path.name} ({vision_onnx_path.stat().st_size / 1048576:.2f} MB)")
        return
    cpu_clip = clip_model.cpu().eval()
    wrapper = VisionEncoderOnly(cpu_clip).eval()
    dummy = torch.randn(1, 3, IMAGE_SIZE, IMAGE_SIZE, dtype=torch.float32)
    with torch.no_grad():
        ref_embed = wrapper(dummy).numpy()

    with tempfile.TemporaryDirectory() as tmpdir:
        fp32_path = os.path.join(tmpdir, "vision_fp32.onnx")
        torch.onnx.export(
            wrapper,
            (dummy,),
            fp32_path,
            input_names=["pixel_values"],
            output_names=["image_embeds"],
            dynamic_axes={"pixel_values": {0: "batch"}, "image_embeds": {0: "batch"}},
            opset_version=17,
            dynamo=False,
        )
        m_onnx = onnx.load(fp32_path, load_external_data=True)
        q4 = MatMulNBitsQuantizer(m_onnx, block_size=64, is_symmetric=True, accuracy_level=4)
        q4.process()
        quant_proto = convert_conv_weights_to_fp16(q4.model.model)
        onnx.save_model(quant_proto, str(vision_onnx_path), save_as_external_data=False)

    # CPU ORT 精度自检
    sess = ort.InferenceSession(str(vision_onnx_path), providers=["CPUExecutionProvider"])
    quant_embed = sess.run(None, {"pixel_values": dummy.numpy()})[0]
    cos_fidelity = float(np.sum(ref_embed * quant_embed))
    sz_mb = vision_onnx_path.stat().st_size / (1024 * 1024)
    print(f"[build-vocab] 视觉模型已写入: vision-encoder.onnx ({sz_mb:.2f} MB), 量化余弦保真度={cos_fidelity:.5f}")
    if cos_fidelity < 0.965:
        raise RuntimeError(f"量化精度低于安全阈值: {cos_fidelity}")


if __name__ == "__main__":
    main()
